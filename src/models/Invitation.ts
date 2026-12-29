import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IInvitation extends Document {
  boardId: Types.ObjectId;
  /** Normalized address of the invited person, who may not have an account yet. */
  email: string;
  invitedBy: Types.ObjectId;
  /** An expired invitation stays "pending"; always check expiresAt as well. */
  status: "pending" | "accepted" | "declined" | "cancelled";
  expiresAt: Date;
}

const InvitationSchema = new Schema<IInvitation>(
  {
    boardId: { type: Schema.Types.ObjectId, ref: "Board", required: true },
    email: { type: String, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", "cancelled"],
      default: "pending",
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

// At most one open invitation per board and address.
InvitationSchema.index(
  { boardId: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } }
);
InvitationSchema.index({ email: 1, status: 1 });

export const Invitation =
  mongoose.models.Invitation ??
  mongoose.model<IInvitation>("Invitation", InvitationSchema);
