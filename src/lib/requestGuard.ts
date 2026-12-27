import type { IncomingHttpHeaders } from "http";

export const MAX_BODY_BYTES = 1024 * 1024;

export interface BodyRejection {
  status: 411 | 413;
  message: string;
}

/**
 * Decides from the headers alone whether a request body is acceptable.
 * The body itself must not be read here: Next.js needs the untouched stream.
 */
export function getBodyRejection(
  headers: IncomingHttpHeaders
): BodyRejection | null {
  // A chunked body has no declared size, so the limit could not be enforced.
  if (headers["transfer-encoding"]) {
    return { status: 411, message: "Content-Length is required" };
  }
  if (Number(headers["content-length"] ?? 0) > MAX_BODY_BYTES) {
    return { status: 413, message: "Request body is too large" };
  }
  return null;
}
