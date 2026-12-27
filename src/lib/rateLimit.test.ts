import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bucketCount,
  MAX_BUCKETS,
  rateLimit,
  resetRateLimit,
} from "./rateLimit";

describe("rateLimit", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("blocks after the limit and reopens after the window", () => {
    const options = { limit: 2, windowMs: 1000 };
    expect(rateLimit("window", options).ok).toBe(true);
    expect(rateLimit("window", options).ok).toBe(true);
    expect(rateLimit("window", options).ok).toBe(false);
    vi.advanceTimersByTime(1001);
    expect(rateLimit("window", options).ok).toBe(true);
  });

  it("can reset one key", () => {
    const options = { limit: 1, windowMs: 1000 };
    rateLimit("reset", options);
    resetRateLimit("reset");
    expect(rateLimit("reset", options).ok).toBe(true);
  });

  it("never stores more than MAX_BUCKETS keys", () => {
    for (let i = 0; i < MAX_BUCKETS + 500; i++) {
      rateLimit(`fake-${i}`, { limit: 1, windowMs: 60_000 });
    }
    expect(bucketCount()).toBeLessThanOrEqual(MAX_BUCKETS);
    // The newest key is still being tracked.
    expect(
      rateLimit(`fake-${MAX_BUCKETS + 499}`, { limit: 1, windowMs: 60_000 }).ok
    ).toBe(false);
  });
});
