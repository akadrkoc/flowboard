import { afterEach, describe, expect, it } from "vitest";
import { sprintDay } from "./sprintDay";

describe("sprintDay", () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it.each(["America/Los_Angeles", "UTC", "Europe/Istanbul", "Pacific/Kiritimati"])(
    "is the chosen calendar day in %s",
    (zone) => {
      process.env.TZ = zone;
      const day = sprintDay("2026-03-01T00:00:00.000Z");
      expect([day.getFullYear(), day.getMonth() + 1, day.getDate(), day.getHours()]).toEqual([
        2026, 3, 1, 0,
      ]);
    }
  );
});
