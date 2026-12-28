import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface ISprint extends Document {
  name: string;
  boardId: Types.ObjectId;
  startDate: Date;
  endDate: Date;
  isActive: boolean;
}

const SprintSchema = new Schema<ISprint>(
  {
    name: { type: String, required: true },
    boardId: { type: Schema.Types.ObjectId, ref: "Board", required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isActive: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// At most one active sprint per board. MongoDB refuses to build this index while
// a board has more; scripts/check-active-sprints.mjs lists such boards.
SprintSchema.index(
  { boardId: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);
export const Sprint =
  mongoose.models.Sprint ?? mongoose.model<ISprint>("Sprint", SprintSchema);

// Without this, a failure to build the index would go unnoticed.
if (Sprint.listenerCount("index") === 0) {
  Sprint.on("index", (err?: Error) => {
    if (err) console.error("[Sprint] Could not create an index:", err.message);
  });
}
