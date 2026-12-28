import mongoose from "mongoose";
import { afterAll, expect, it, vi } from "vitest";
import { connectDB } from "@/lib/mongodb";

afterAll(() => mongoose.disconnect());

it("reports when old data prevents the active sprint index", async () => {
  await connectDB();
  const boardId = new mongoose.Types.ObjectId();
  await mongoose.connection.db!.collection("sprints").insertMany([
    { boardId, name: "First", isActive: true },
    { boardId, name: "Second", isActive: true },
  ]);

  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { Sprint } = await import("@/models/Sprint");
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("[Sprint]"),
      expect.stringContaining("E11000")
    )
  );
  // The app keeps working with the existing data.
  expect(await Sprint.countDocuments({ boardId })).toBe(2);
});
