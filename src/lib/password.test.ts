import { describe, expect, it } from "vitest";
import {
  normalizeEmail,
  validateEmail,
  validateName,
  validatePassword,
  hashPassword,
  verifyPassword,
} from "@/lib/password";
import { validateEmail as validateGraphQLEmail } from "@/graphql/auth";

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
    expect(validatePassword("ninechars")).toBeTruthy();
    expect(validatePassword("longenough")).toBeNull();
  });

  it("rejects passwords longer than 72 UTF-8 bytes", () => {
    const seventyTwoBytes = "correct-horse-".repeat(6).slice(0, 72);
    expect(validatePassword(seventyTwoBytes)).toBeNull();
    expect(validatePassword(seventyTwoBytes + "x")).toBeTruthy();
    // 40 characters, but 80 bytes
    expect(validatePassword("şğ".repeat(20))).toBeTruthy();
  });

  it("rejects blank and common passwords", () => {
    expect(validatePassword(" ".repeat(12))).toBeTruthy();
    expect(validatePassword("password123")).toBeTruthy();
    expect(validatePassword("Password123")).toBeTruthy();
  });

  it("rejects emails over 254 characters", () => {
    expect(validateEmail("a".repeat(242) + "@example.com")).toBeNull();
    expect(validateEmail("a".repeat(243) + "@example.com")).toBeTruthy();
  });

  it("accepts and rejects the expected email shapes", () => {
    expect(validateEmail("first.last+tag@mail.example.co.uk")).toBeNull();
    expect(validateEmail("user@localhost")).toBeTruthy();
    expect(validateEmail("user@example..com")).toBeTruthy();
    expect(validateEmail("a@b@example.com")).toBeTruthy();
  });

  it("validates hostile emails in under 50 ms (ReDoS)", () => {
    const hostile = "a@" + ".".repeat(1_000_000) + "@";
    const startedAt = performance.now();
    expect(validateEmail(hostile)).toBeTruthy();
    expect(() => validateGraphQLEmail(hostile)).toThrow();
    expect(performance.now() - startedAt).toBeLessThan(50);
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
