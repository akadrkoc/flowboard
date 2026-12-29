import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_IP_HEADER } from "@/lib/clientIp";

const { create, findOne } = vi.hoisted(() => ({ create: vi.fn(), findOne: vi.fn() }));
vi.mock("@/lib/mongodb", () => ({ connectDB: vi.fn() }));
vi.mock("@/models/User", () => ({ User: { create, findOne } }));
vi.mock("@/graphql/securityAudit", () => ({ logSecurityEvent: vi.fn(), AUDIT_ACTIONS: {} }));
vi.mock("bcryptjs", () => ({
  default: { hash: vi.fn(async () => "hash"), compare: vi.fn() },
}));

import bcrypt from "bcryptjs";
import { POST } from "./route";

let nextIp = 1;

function register(headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [CLIENT_IP_HEADER]: `203.0.113.${nextIp++}`,
        ...headers,
      },
      body: JSON.stringify({
        name: "Ada",
        email: "ada@example.com",
        password: "a-decent-passphrase",
      }),
    })
  );
}

describe("POST /api/auth/register", () => {
  beforeEach(() => {
    vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
    create.mockReset().mockResolvedValue({ _id: "u1" });
    findOne.mockReset().mockReturnValue({ lean: async () => null });
  });

  it("creates an account for a same-origin JSON request", async () => {
    const res = await register({
      Origin: "http://localhost:3000",
      "Content-Type": "application/json; charset=utf-8",
    });
    expect(res.status).toBe(201);
  });

  it("rejects other content types with 415", async () => {
    expect((await register({ "Content-Type": "text/plain" })).status).toBe(415);
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects foreign origins with 403", async () => {
    expect((await register({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await register({ Origin: "null" })).status).toBe(403);
    expect(create).not.toHaveBeenCalled();
  });

  it("maps a duplicate key race to 409", async () => {
    create.mockRejectedValue(Object.assign(new Error("dup"), { code: 11000 }));
    expect((await register()).status).toBe(409);
  });

  it("returns 429 with Retry-After on the 11th attempt, before bcrypt", async () => {
    const ip = { [CLIENT_IP_HEADER]: "198.51.100.1" };
    for (let i = 0; i < 10; i++) expect((await register(ip)).status).toBe(201);
    vi.mocked(bcrypt.hash).mockClear();
    const res = await register(ip);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(bcrypt.hash).not.toHaveBeenCalled();
  });
});
