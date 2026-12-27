import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_IP_HEADER,
  readClientIp,
  resolveClientIp,
  setClientIpHeader,
} from "./clientIp";
import { rateLimit } from "./rateLimit";

afterEach(() => vi.unstubAllEnvs());

describe("resolveClientIp", () => {
  const socket = "10.0.0.9";

  it("ignores X-Forwarded-For with zero trusted proxies", () => {
    expect(resolveClientIp("1.1.1.1", socket, 0)).toBe(socket);
  });

  it("takes the Nth value from the right", () => {
    const header = "6.6.6.6, 203.0.113.7, 10.0.0.1";
    expect(resolveClientIp(header, socket, 1)).toBe("10.0.0.1");
    expect(resolveClientIp(header, socket, 2)).toBe("203.0.113.7");
  });

  it("falls back to the socket when the header is short or malformed", () => {
    expect(resolveClientIp(undefined, socket, 1)).toBe(socket);
    expect(resolveClientIp("1.1.1.1", socket, 2)).toBe(socket);
    expect(resolveClientIp("not-an-ip", socket, 1)).toBe(socket);
  });

  it("treats IPv4-mapped IPv6 and IPv4 as the same client", () => {
    expect(resolveClientIp(undefined, "::ffff:127.0.0.1", 0)).toBe("127.0.0.1");
  });
});

describe("rate limiting over HTTP", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  async function countAllowed(hops: string, requests: number, limit: number) {
    vi.stubEnv("TRUSTED_PROXY_HOPS", hops);
    server = createServer((req, res) => {
      setClientIpHeader(req);
      const ip = readClientIp(req.headers[CLIENT_IP_HEADER]);
      const { ok } = rateLimit(`test-${hops}:${ip}`, { limit, windowMs: 60_000 });
      res.writeHead(ok ? 200 : 429).end();
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    let allowed = 0;
    for (let i = 0; i < requests; i++) {
      const res = await fetch(`http://127.0.0.1:${port}/`, {
        headers: {
          "X-Forwarded-For": `198.51.100.${i}`,
          // A client must not be able to set the internal header itself.
          [CLIENT_IP_HEADER]: `192.0.2.${i}`,
        },
      });
      if (res.status === 200) allowed++;
    }
    return allowed;
  }

  it("cannot be bypassed by rotating X-Forwarded-For when hops is 0", async () => {
    expect(await countAllowed("0", 30, 10)).toBe(10);
  });

  it("separates clients behind one trusted proxy", async () => {
    expect(await countAllowed("1", 30, 10)).toBe(30);
  });
});
