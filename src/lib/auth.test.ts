import bcrypt from "bcryptjs";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { CLIENT_IP_HEADER } from "./clientIp";

const findOne = vi.hoisted(() => vi.fn());
vi.mock("@/lib/mongodb", () => ({ connectDB: vi.fn() }));
vi.mock("@/models/User", () => ({ User: { findOne } }));

vi.mock("@/graphql/securityAudit", () => ({ logSecurityEvent: vi.fn(), AUDIT_ACTIONS: {} }));
const isSessionCurrent = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sessionVersion", () => ({ isSessionCurrent }));

import { authOptions } from "./auth";

const PASSWORD = "the-right-password";
const passwordHash = bcrypt.hashSync(PASSWORD, 4);

type Authorize = (
  credentials: { email: string; password: string },
  req: { headers: Record<string, string> }
) => Promise<{ id: string } | null>;

const authorize = (
  authOptions.providers[0] as unknown as { options: { authorize: Authorize } }
).options.authorize;

function login(email: string, password: string, ip: string) {
  return authorize({ email, password }, { headers: { [CLIENT_IP_HEADER]: ip } });
}

describe("login", () => {
  let compare: MockInstance<typeof bcrypt.compare>;

  beforeEach(() => {
    findOne.mockImplementation(({ email }: { email: string }) => ({
      select: async () => {
        if (email.startsWith("missing")) return null;
        if (email.startsWith("oauth")) return { _id: "u2", email, name: "O" };
        return { _id: "u1", email, name: "Ada", passwordHash };
      },
    }));
    // Real cost-12 comparisons would make this suite slow; keep correctness only.
    compare = vi
      .spyOn(bcrypt, "compare")
      .mockImplementation((async (password: string, hash: string) =>
        hash === passwordHash && password === PASSWORD) as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it("rejects the correct password after 10 failures, before bcrypt runs", async () => {
    for (let i = 0; i < 10; i++) {
      expect(await login("ada@example.com", "wrong", "192.0.2.1")).toBeNull();
    }
    compare.mockClear();
    await expect(login("ada@example.com", PASSWORD, "192.0.2.1")).rejects.toThrow(
      "RATE_LIMITED"
    );
    expect(compare).not.toHaveBeenCalled();

    // The account itself is not locked: its owner can sign in from elsewhere.
    expect(await login("ada@example.com", PASSWORD, "192.0.2.2")).toMatchObject({
      id: "u1",
    });
  });

  it("applies the failure limit to parallel attempts too", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => login("par@example.com", "wrong", "192.0.2.3"))
    );
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(10);
  });

  it("resets the failure counter after a successful login", async () => {
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 9; i++) await login("reset@example.com", "wrong", "192.0.2.4");
      expect(await login("reset@example.com", PASSWORD, "192.0.2.4")).toBeTruthy();
    }
  });

  it("allows at most 50 attempts per IP across all emails", async () => {
    for (let i = 0; i < 50; i++) {
      expect(await login(`missing${i}@example.com`, "wrong", "192.0.2.5")).toBeNull();
    }
    await expect(login("ada@example.com", PASSWORD, "192.0.2.5")).rejects.toThrow(
      "RATE_LIMITED"
    );
  });

  it("does the same bcrypt work for unknown and password-less accounts", async () => {
    for (const email of ["missing@example.com", "oauth@example.com"]) {
      compare.mockClear();
      expect(await login(email, "whatever-pass", "192.0.2.6")).toBeNull();
      expect(compare).toHaveBeenCalledTimes(1);
      expect(bcrypt.getRounds(compare.mock.calls[0][1] as string)).toBe(12);
    }
  });

  it("still accepts existing passwords longer than 72 bytes", async () => {
    compare.mockResolvedValue(true as never);
    expect(await login("long@example.com", "x".repeat(100), "192.0.2.7")).toBeTruthy();
  });
});

describe("session check", () => {
  const { jwt, session } = authOptions.callbacks!;
  /** One request: checks the token and builds the session from it. */
  async function check(token: Record<string, unknown>) {
    const checked = await jwt!({ token } as never);
    const result = await session!({
      session: { user: { name: "Ada" } },
      token: checked,
    } as never);
    return { token: checked, session: result as { user: { id?: string }; unverified?: boolean } };
  }

  it("ends a session with an outdated version", async () => {
    isSessionCurrent.mockResolvedValue(false);
    const { token, session } = await check({ userId: "u1", sessionVersion: 0 });
    expect(token.userId).toBeUndefined();
    expect(session.user.id).toBeUndefined();
  });

  it("rejects requests while the database is down, but keeps the session", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    isSessionCurrent.mockRejectedValueOnce(new Error("Database down"));
    const failed = await check({ userId: "u1", sessionVersion: 3 });
    expect(failed.session.user.id).toBeUndefined();
    expect(failed.session.unverified).toBe(true);

    isSessionCurrent.mockResolvedValue(true);
    const recovered = await check(failed.token);
    expect(recovered.session.user.id).toBe("u1");
    expect(recovered.session.unverified).toBeUndefined();
    expect(isSessionCurrent).toHaveBeenLastCalledWith("u1", 3);
  });
});
