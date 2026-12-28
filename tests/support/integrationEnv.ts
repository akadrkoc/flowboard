import { randomUUID } from "crypto";
import { inject, vi } from "vitest";

// Runs before each integration test file, so connectDB() sees only these values.
// Files run in parallel and clear their database, so each one gets its own.
vi.stubEnv(
  "MONGODB_URI",
  inject("mongoUri").replace("flowboard-test", `test-${randomUUID()}`)
);
vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
vi.stubEnv("NEXTAUTH_SECRET", "integration-tests-only");
