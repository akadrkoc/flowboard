import { inject, vi } from "vitest";

// Runs before each integration test file, so connectDB() sees only these values.
vi.stubEnv("MONGODB_URI", inject("mongoUri"));
vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
vi.stubEnv("NEXTAUTH_SECRET", "integration-tests-only");
