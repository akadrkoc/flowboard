import { isIP } from "net";
import type { IncomingMessage } from "http";

/**
 * Internal header that carries the resolved client IP from server.ts to the
 * route handlers, which cannot see the socket. server.ts always overwrites it,
 * so a value sent by the client never gets through.
 */
export const CLIENT_IP_HEADER = "x-flowboard-client-ip";

/** Number of reverse proxies in front of the app (validated in env.ts). */
export function getTrustedProxyHops(): number {
  return parseInt(process.env.TRUSTED_PROXY_HOPS || "0", 10);
}

function normalizeIp(value: string | undefined): string | null {
  // Node reports IPv4 clients on a dual-stack socket as "::ffff:1.2.3.4".
  const ip = value?.trim().replace(/^::ffff:(?=\d+\.)/i, "") ?? "";
  return isIP(ip) ? ip : null;
}

/**
 * Each trusted proxy appends the address it saw to X-Forwarded-For, so only the
 * last `hops` values are reliable. Anything further left can be forged.
 */
export function resolveClientIp(
  forwardedFor: string | string[] | undefined,
  socketAddress: string | undefined,
  hops: number = getTrustedProxyHops()
): string {
  const socketIp = normalizeIp(socketAddress) ?? "unknown";
  if (hops === 0) return socketIp;

  const values = String(forwardedFor ?? "").split(",");
  return normalizeIp(values[values.length - hops]) ?? socketIp;
}

/** Called by server.ts for every HTTP request. */
export function setClientIpHeader(req: IncomingMessage): void {
  req.headers[CLIENT_IP_HEADER] = resolveClientIp(
    req.headers["x-forwarded-for"],
    req.socket.remoteAddress
  );
}

/** Reads the header in route handlers. It is missing only under `npm run dev:next`. */
export function readClientIp(value: string | string[] | null | undefined): string {
  return typeof value === "string" && value ? value : "unknown";
}
