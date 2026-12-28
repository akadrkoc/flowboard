// Lists boards that have more than one active sprint. Read-only: it runs a single
// query and changes nothing. Such boards prevent MongoDB from building the unique
// index in src/models/Sprint.ts.
//
// Usage: set MONGODB_URI, then run: node scripts/check-active-sprints.mjs
import mongoose from "mongoose";

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("MONGODB_URI is not set.");
  process.exit(2);
}

// No models are loaded, so Mongoose creates no collections or indexes either.
await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
try {
  const boards = await mongoose.connection
    .collection("sprints")
    .aggregate([
      { $match: { isActive: true } },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: "$boardId",
          sprints: { $push: { id: "$_id", name: "$name", createdAt: "$createdAt" } },
        },
      },
      { $match: { "sprints.1": { $exists: true } } },
    ])
    .toArray();

  if (boards.length === 0) {
    console.log("OK: no board has more than one active sprint.");
  } else {
    console.log(`${boards.length} board(s) have more than one active sprint:`);
    for (const { _id, sprints } of boards) {
      console.log(`\nBoard ${_id}`);
      for (const { id, name, createdAt } of sprints) {
        console.log(`  ${id}  ${createdAt?.toISOString() ?? "no date"}  ${name}`);
      }
    }
    process.exitCode = 1;
  }
} finally {
  await mongoose.disconnect();
}
