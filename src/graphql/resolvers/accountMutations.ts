import { GraphQLError } from "graphql";
import type { ClientSession } from "mongoose";
import type { GraphQLContext } from "@/app/api/graphql/route";
import { actionLimitKey, limitAction } from "@/graphql/actionLimit";
import { requireAuth } from "@/graphql/auth";
import { broadcastBoardChanged } from "@/graphql/realtimeBroadcast";
import { AUDIT_ACTIONS, logSecurityEvent } from "@/graphql/securityAudit";
import { inTransaction } from "@/graphql/transaction";
import { UNASSIGNED_COLOR } from "@/lib/assignee";
import { connectDB } from "@/lib/mongodb";
import { hashPassword, validatePassword, verifyPassword } from "@/lib/password";
import { resetRateLimit } from "@/lib/rateLimit";
import { disconnectUser } from "@/lib/realtime";
import { REVOKE_SESSIONS } from "@/lib/sessionVersion";
import { Activity } from "@/models/Activity";
import { AuditLog } from "@/models/AuditLog";
import { Board } from "@/models/Board";
import { Card } from "@/models/Card";
import { Comment } from "@/models/Comment";
import { Invitation } from "@/models/Invitation";
import { User } from "@/models/User";

const DELETED_USER_NAME = "Deleted user";

const badInput = (message: string) =>
  new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });

/** Asks for the password again, so an unattended browser is not enough. */
async function requirePassword(userId: string, password: string) {
  limitAction("passwordCheck", userId);
  await connectDB();
  const user = await User.findById(userId).select("+passwordHash");
  if (!(await verifyPassword(password, user?.passwordHash))) {
    await logSecurityEvent({
      actorId: userId,
      action: AUDIT_ACTIONS.PASSWORD_CHECK_FAILED,
    });
    throw badInput("The current password is not correct");
  }
  resetRateLimit(actionLimitKey("passwordCheck", userId));
  return user!;
}

/** Removes a person from everything they were part of. Returns those boards. */
async function removeUser(
  user: { id: string; email: string },
  session: ClientSession
): Promise<string[]> {
  const { id: userId, email } = user;
  // Deleted first: a transaction that gives this user a board writes to the
  // same document (see userLock.ts), so one of the two has to start over.
  const { deletedCount } = await User.deleteOne({ _id: userId }, { session });
  if (deletedCount === 0) return [];
  if (await Board.exists({ ownerId: userId }).session(session)) {
    throw badInput("Transfer or delete the boards you own first");
  }

  const boards = await Board.find({ memberIds: userId }).session(session).distinct("_id");
  await Board.updateMany({ memberIds: userId }, { $pull: { memberIds: userId } }, { session });
  await Card.updateMany(
    { assigneeId: userId },
    { assigneeId: null, assigneeInitials: "", assigneeColor: UNASSIGNED_COLOR },
    { session }
  );
  await Comment.updateMany(
    { authorId: userId },
    { $set: { authorName: DELETED_USER_NAME }, $unset: { authorImage: 1 } },
    { session }
  );
  await Activity.updateMany(
    { actorId: userId },
    { $set: { actorName: DELETED_USER_NAME }, $unset: { actorImage: 1 } },
    { session }
  );
  await Activity.updateMany(
    { assigneeId: userId },
    { text: `Assigned to ${DELETED_USER_NAME}` },
    { session }
  );
  await Invitation.deleteMany({ email }, { session });
  // Older entries of the audit log contain the address of the invited person.
  await AuditLog.updateMany({ details: email }, { $unset: { details: 1 } }, { session });
  return boards.map(String);
}

export const accountMutations = {
  changePassword: async (
    _: unknown,
    { currentPassword, newPassword }: { currentPassword: string; newPassword: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    const passwordError = validatePassword(newPassword);
    if (passwordError) throw badInput(passwordError);
    const user = await requirePassword(userId, currentPassword);

    const passwordHash = await hashPassword(newPassword);
    const { matchedCount } = await User.updateOne(
      // Only if nobody changed the password since it was checked.
      { _id: userId, passwordHash: user.passwordHash },
      { $set: { passwordHash }, ...REVOKE_SESSIONS }
    );
    if (matchedCount === 0) throw badInput("The current password is not correct");

    disconnectUser(userId);
    await logSecurityEvent({ actorId: userId, action: AUDIT_ACTIONS.PASSWORD_CHANGED });
    return true;
  },

  signOutEverywhere: async (_: unknown, __: unknown, ctx: GraphQLContext) => {
    const userId = requireAuth(ctx);
    limitAction("signOutEverywhere", userId);
    await connectDB();
    await User.updateOne({ _id: userId }, REVOKE_SESSIONS);

    disconnectUser(userId);
    await logSecurityEvent({ actorId: userId, action: AUDIT_ACTIONS.SESSIONS_REVOKED });
    return true;
  },

  deleteAccount: async (
    _: unknown,
    { password }: { password: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    const user = await requirePassword(userId, password);

    const boardIds = await inTransaction((session) => removeUser(user, session));

    disconnectUser(userId);
    for (const boardId of boardIds) broadcastBoardChanged(ctx, boardId);
    await logSecurityEvent({ actorId: userId, action: AUDIT_ACTIONS.ACCOUNT_DELETED });
    return true;
  },
};
