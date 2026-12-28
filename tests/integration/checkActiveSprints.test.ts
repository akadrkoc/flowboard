import { spawnSync } from "child_process";
import mongoose from "mongoose";
import { afterAll, beforeAll, expect, it } from "vitest";
import { connectDB } from "@/lib/mongodb";

beforeAll(async () => {
  await connectDB();
});
afterAll(() => mongoose.disconnect());

it("reports boards with several active sprints without changing them", async () => {
  // No model is loaded here, so the unique index does not exist. This stands for
  // data written by older versions.
  const sprints = mongoose.connection.db!.collection("sprints");
  const bad = new mongoose.Types.ObjectId();
  const good = new mongoose.Types.ObjectId();
  const run = () =>
    spawnSync(process.execPath, ["scripts/check-active-sprints.mjs"], { encoding: "utf8" });

  await sprints.insertMany([
    { boardId: good, name: "Only", isActive: true },
    { boardId: bad, name: "Past", isActive: false },
    { boardId: bad, name: "First", isActive: true },
  ]);
  expect(run().status).toBe(0);

  await sprints.insertOne({ boardId: bad, name: "Second", isActive: true });
  const before = await sprints.find().toArray();
  const { status, stdout } = run();
  expect(status).toBe(1);
  expect(stdout).toContain(`Board ${bad}`);
  expect(stdout).toContain("First");
  expect(stdout).toContain("Second");
  expect(stdout).not.toContain(`Board ${good}`);
  expect(await sprints.find().toArray()).toEqual(before);
});
