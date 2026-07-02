import { describe, expect, it } from "vitest";
import {
  normalizeEmail,
  validateEmail,
  validateName,
  validatePassword,
  hashPassword,
  verifyPassword,
} from "@/lib/password";

describe("password helpers", () => {
  it("normalizes email", () => {
    expect(normalizeEmail("  User@Example.COM ")).toBe("user@example.com");
  });

  it("validates email", () => {
    expect(validateEmail("bad")).toBeTruthy();
    expect(validateEmail("user@example.com")).toBeNull();
  });

  it("validates password length", () => {
    expect(validatePassword("short")).toBeTruthy();
    expect(validatePassword("longenough")).toBeNull();
  });

  it("validates name", () => {
    expect(validateName("")).toBeTruthy();
    expect(validateName("Ada")).toBeNull();
  });

  it("hashes and verifies passwords", async () => {
    const hash = await hashPassword("testpassword");
    expect(await verifyPassword("testpassword", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });
});
