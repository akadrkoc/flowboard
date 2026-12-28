import { request as httpRequest } from "http";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { getFreePort, startAppServer } from "../support/appServer";
import { HttpClient } from "../support/httpClient";

const PASSWORD = "a-decent-passphrase";

type AppServer = Awaited<ReturnType<typeof startAppServer>>;

async function start(trustedProxyHops: number): Promise<AppServer> {
  return startAppServer({
    mongoUri: inject("mongoUri"),
    port: await getFreePort(),
    publicUrl: "https://flowboard.test",
    trustedProxyHops,
  });
}

describe("compiled server behind one proxy", () => {
  let server: AppServer;
  let lastOctet = 1;
  /** Each client has its own IP, so tests do not share rate limits. */
  const newClient = () => new HttpClient(server.url, `203.0.113.${lastOctet++}`);

  beforeAll(async () => {
    server = await start(1);
  });
  afterAll(() => server?.stop());

  it("registers, logs in and opens a protected page", async () => {
    const client = newClient();
    expect((await client.register("ada@example.com", PASSWORD)).status).toBe(201);
    expect((await client.register("ada@example.com", PASSWORD)).status).toBe(409);
    expect((await client.request("/")).status).toBe(307);

    expect((await client.login("ada@example.com", PASSWORD)).status).toBe(200);
    expect((await client.request("/")).status).toBe(200);
    expect(await client.graphql(`{ me { email } }`)).toEqual({
      data: { me: { email: "ada@example.com" } },
    });
  });

  it("sets a protected session cookie", async () => {
    const client = newClient();
    await client.register("cookie@example.com", PASSWORD);
    const res = await client.login("cookie@example.com", PASSWORD);
    const cookie = res.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Secure-next-auth.session-token="));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it("answers wrong passwords and unknown accounts the same way", async () => {
    const client = newClient();
    await client.register("known@example.com", PASSWORD);
    const wrong = await client.login("known@example.com", "wrong-password");
    const unknown = await client.login("unknown@example.com", "wrong-password");
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.text()).toBe(await unknown.text());
  });

  it("blocks the right password after 10 failures, but only for that IP", async () => {
    const client = newClient();
    await client.register("target@example.com", PASSWORD);
    for (let i = 0; i < 10; i++) {
      expect((await client.login("target@example.com", "wrong-password")).status).toBe(401);
    }
    const blocked = await client.login("target@example.com", PASSWORD);
    expect(blocked.status).toBe(401);
    expect(await blocked.text()).toContain("RATE_LIMITED");
    expect((await newClient().login("target@example.com", PASSWORD)).status).toBe(200);
  });

  it("limits registration to 10 per IP", async () => {
    const client = newClient();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await client.register(`bulk${i}@example.com`, PASSWORD)).status);
    }
    expect(statuses).toEqual([...Array(10).fill(201), 429]);
  });

  it("rejects cross-site registration", async () => {
    const res = await newClient().postJson(
      "/api/auth/register",
      { name: "Eve", email: "eve@example.com", password: PASSWORD },
      { Origin: "https://evil.example" }
    );
    expect(res.status).toBe(403);
  });

  it("sends security headers on pages and API routes", async () => {
    for (const path of ["/login", "/api/auth/csrf"]) {
      const { headers } = await newClient().request(path);
      const csp = headers.get("content-security-policy");
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain("unsafe-eval");
      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(headers.get("strict-transport-security")).toContain("max-age=");
      expect(headers.has("x-powered-by")).toBe(false);
    }
  });

  it("redirects to login instead of failing on a malformed Bearer header", async () => {
    const res = await newClient().request("/", {
      headers: { Authorization: "Bearer %E0%A4%A" },
    });
    expect(res.status).toBe(307);
  });

  it("does not expose the image optimizer or the schema", async () => {
    const client = newClient();
    const image = await client.request("/_next/image?url=%2Ffavicon.ico&w=64&q=75");
    expect(image.status).toBe(404);
    const introspection = await client.graphql(`{ __schema { types { name } } }`);
    expect(introspection.errors[0].extensions.code).toBe("GRAPHQL_VALIDATION_FAILED");
  });

  it.each([
    [413, { "Content-Length": String(2 * 1024 * 1024) }],
    [411, { "Transfer-Encoding": "chunked" }],
  ])("answers %i before reading an unacceptable body", async (status, headers) => {
    // fetch does not allow setting these headers.
    const received = await new Promise((resolve, reject) => {
      const req = httpRequest(
        `${server.url}/api/graphql`,
        { method: "POST", headers },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on("error", reject);
      req.write("{");
    });
    expect(received).toBe(status);
  });
});

describe("compiled server without a proxy", () => {
  let server: AppServer;
  beforeAll(async () => {
    server = await start(0);
  });
  afterAll(() => server?.stop());

  it("cannot be fooled by a rotating X-Forwarded-For", async () => {
    const client = new HttpClient(server.url, "unused");
    let blocked = 0;
    for (let i = 0; i < 130; i++) {
      const res = await client.postJson(
        "/api/graphql",
        { query: `{ me { id } }` },
        {
          "X-Forwarded-For": `198.51.100.${i}`,
          "X-Flowboard-Client-Ip": `192.0.2.${i}`,
        }
      );
      if (res.status === 429) blocked++;
    }
    expect(blocked).toBe(10); // the limit is 120 per minute
  });
});
