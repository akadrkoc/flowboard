import type { Model } from "mongoose";
import { User, type IUser } from "../models/User";
import { connectDB } from "./mongodb";

/**
 * Every session token carries the version the user had at login. Raising the
 * number on the user (see REVOKE_SESSIONS) therefore ends all older sessions.
 * A missing number counts as 0, so sessions from before this feature still work.
 *
 * Throws when the database cannot be reached; that must not end a session.
 */
export async function isSessionCurrent(
  userId: string,
  sessionVersion: unknown
): Promise<boolean> {
  await connectDB();
  const user = await (User as Model<IUser>)
    .findById(userId)
    .select("sessionVersion")
    .lean();
  return user !== null && (user.sessionVersion ?? 0) === (sessionVersion ?? 0);
}

/** Add this to an update of a user, then call disconnectUser(). */
export const REVOKE_SESSIONS = { $inc: { sessionVersion: 1 } };
