import { describe, expect, it } from "vitest";
import { getBodyRejection, MAX_BODY_BYTES } from "./requestGuard";

describe("getBodyRejection", () => {
  it("allows requests without a body and bodies up to 1 MB", () => {
    expect(getBodyRejection({})).toBeNull();
    expect(getBodyRejection({ "content-length": String(MAX_BODY_BYTES) })).toBeNull();
  });

  it("rejects declared bodies over 1 MB with 413", () => {
    const result = getBodyRejection({ "content-length": String(MAX_BODY_BYTES + 1) });
    expect(result?.status).toBe(413);
  });

  it("rejects chunked bodies with 411", () => {
    expect(getBodyRejection({ "transfer-encoding": "chunked" })?.status).toBe(411);
  });
});
