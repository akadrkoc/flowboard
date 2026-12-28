import mongoose from "mongoose";
import { afterAll, expect, it, vi } from "vitest";
import { connectDB } from "@/lib/mongodb";

afterAll(() => mongoose.disconnect());

it("connects again after a failed attempt", async () => {
  const reachable = process.env.MONGODB_URI!;
  vi.stubEnv("MONGODB_URI", "mongodb://127.0.0.1:1/x?serverSelectionTimeoutMS=100");
  await expect(connectDB()).rejects.toThrow();
  vi.stubEnv("MONGODB_URI", reachable);
  await connectDB();
  expect(mongoose.connection.readyState).toBe(1);
});
