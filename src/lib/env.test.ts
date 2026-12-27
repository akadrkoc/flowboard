import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STRONG_SECRET = "0123456789abcdef0123456789abcdef";

// validateEnv remembers success per module instance, so load a fresh copy.
async function loadValidateEnv() {
  vi.resetModules();
  return (await import("./env")).validateEnv;
}

describe("validateEnv", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("MONGODB_URI", "mongodb://127.0.0.1:27017/test");
    vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
    vi.stubEnv("NEXTAUTH_SECRET", STRONG_SECRET);
    vi.stubEnv("TRUSTED_PROXY_HOPS", "0");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("accepts a complete production configuration", async () => {
    expect(await loadValidateEnv()).not.toThrow();
  });

  it("keeps failing on repeated calls", async () => {
    vi.stubEnv("MONGODB_URI", "");
    const validateEnv = await loadValidateEnv();
    expect(validateEnv).toThrow(/MONGODB_URI/);
    expect(validateEnv).toThrow(/MONGODB_URI/);
  });

  it("rejects short and example secrets in production only", async () => {
    vi.stubEnv("NEXTAUTH_SECRET", "too-short");
    expect(await loadValidateEnv()).toThrow(/NEXTAUTH_SECRET/);
    vi.stubEnv("NEXTAUTH_SECRET", "generate-a-random-secret-here");
    expect(await loadValidateEnv()).toThrow(/NEXTAUTH_SECRET/);
    vi.stubEnv("NODE_ENV", "development");
    expect(await loadValidateEnv()).not.toThrow();
  });

  it("requires TRUSTED_PROXY_HOPS in production only", async () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", undefined);
    expect(await loadValidateEnv()).toThrow(/TRUSTED_PROXY_HOPS/);
    vi.stubEnv("NODE_ENV", "development");
    expect(await loadValidateEnv()).not.toThrow();
  });

  it("rejects an invalid TRUSTED_PROXY_HOPS everywhere", async () => {
    vi.stubEnv("NODE_ENV", "development");
    for (const value of ["-1", "1.5", "2abc"]) {
      vi.stubEnv("TRUSTED_PROXY_HOPS", value);
      expect(await loadValidateEnv()).toThrow(/TRUSTED_PROXY_HOPS/);
    }
  });

  it("does not require deploy-only settings while building", async () => {
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    vi.stubEnv("TRUSTED_PROXY_HOPS", undefined);
    vi.stubEnv("NEXTAUTH_SECRET", "build-only");
    expect(await loadValidateEnv()).not.toThrow();
  });
});
