import type { HydratedDocument } from "mongoose";
import { Invitation, type IInvitation } from "@/models/Invitation";

export const INVITATION_DAYS = 7;

/** Matches invitations that can still be accepted. */
export const openInvitation = () => ({
  status: "pending" as const,
  expiresAt: { $gt: new Date() },
});

/** Creates an invitation, or extends the one this address already has. */
export async function saveInvitation(
  boardId: string,
  email: string,
  invitedBy: string
): Promise<HydratedDocument<IInvitation>> {
  const save = () =>
    Invitation.findOneAndUpdate(
      { boardId, email, status: "pending" },
      {
        invitedBy,
        expiresAt: new Date(Date.now() + INVITATION_DAYS * 24 * 60 * 60_000),
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );
  try {
    return await save();
  } catch (err) {
    // A parallel request created it first; the unique index allows only one.
    if ((err as { code?: unknown }).code !== 11000) throw err;
    return save();
  }
}
