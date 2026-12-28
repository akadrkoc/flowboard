import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleAt } from "./scheduleAt";

const DAY = 86_400_000;

describe("scheduleAt", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits longer than the 24.8 day limit of setTimeout", () => {
    const callback = vi.fn();
    scheduleAt(Date.now() + 60 * DAY, callback);
    vi.advanceTimersByTime(59 * DAY);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DAY);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("can be cancelled and then leaves no timer behind", () => {
    const callback = vi.fn();
    const cancel = scheduleAt(Date.now() + 60 * DAY, callback);
    vi.advanceTimersByTime(30 * DAY);
    cancel();
    expect(vi.getTimerCount()).toBe(0);
  });
});
