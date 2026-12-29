import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IAuditLog extends Document {
  /** Missing for account events. */
  boardId?: Types.ObjectId;
  /** Missing for a failed login to an account that does not exist. */
  actorId?: Types.ObjectId;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: string;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    boardId: { type: Schema.Types.ObjectId, ref: "Board" },
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    action: { type: String, required: true },
    targetType: { type: String },
    targetId: { type: String },
    details: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);

AuditLogSchema.index({ boardId: 1, createdAt: -1 });

export const AuditLog =
  mongoose.models.AuditLog ??
  mongoose.model<IAuditLog>("AuditLog", AuditLogSchema);
