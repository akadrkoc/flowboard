import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 10;
// bcrypt silently ignores everything after byte 72.
const MAX_PASSWORD_BYTES = 72;
export const MAX_EMAIL_LENGTH = 254;
// Excluding "." from the domain labels leaves one way to match, so this runs in
// linear time.
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

// A valid cost-12 hash of a discarded random value. Comparing against it makes a
// login for an unknown account take as long as one with a wrong password.
const DUMMY_PASSWORD_HASH =
  "$2b$12$ujjXrcB7qdbfXFH4gChV/.L2TYl9Z0mXoXrafNGTsd4kyzbe1BCnm";

// Only entries that would pass the length rule are useful here.
const COMMON_PASSWORDS = new Set([
  "0000000000",
  "0123456789",
  "0987654321",
  "1111111111",
  "1234512345",
  "1234567890",
  "12345678910",
  "123456789a",
  "1q2w3e4r5t",
  "1q2w3e4r5t6y",
  "1qaz2wsx3edc",
  "aaaaaaaaaa",
  "abcdefghij",
  "abcd123456",
  "administrator",
  "changeme123",
  "football123",
  "iloveyou123",
  "letmein123",
  "password12",
  "password123",
  "password1234",
  "password12345",
  "passwordpassword",
  "q1w2e3r4t5",
  "qwerty1234",
  "qwerty12345",
  "qwerty123456",
  "qwertyuiop",
  "qwertyuiop123",
  "superman123",
  "welcome123",
  "welcome1234",
]);

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateEmail(email: string): string | null {
  const normalized = normalizeEmail(email);
  if (normalized.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(normalized)) {
    return "Enter a valid email address";
  }
  return null;
}

export function validatePassword(password: string): string | null {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
    return "Password is too long";
  }
  if (!password.trim()) {
    return "Password cannot be only spaces";
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return "This password is too common";
  }
  return null;
}

export function validateName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name is required";
  if (trimmed.length > 100) return "Name is too long";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  passwordHash: string | undefined
): Promise<boolean> {
  const matches = await bcrypt.compare(
    password,
    passwordHash ?? DUMMY_PASSWORD_HASH
  );
  return Boolean(passwordHash) && matches;
}
