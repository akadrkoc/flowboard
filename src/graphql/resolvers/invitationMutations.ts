import { GraphQLError } from "graphql";
import type { GraphQLContext } from "@/app/api/graphql/route";
import { limitAction } from "@/graphql/actionLimit";
import { requireAuth, requireBoardOwner, validateEmail } from "@/graphql/auth";
import { openInvitation, saveInvitation } from "@/graphql/invitations";
import { broadcastMembersChanged } from "@/graphql/realtimeBroadcast";
import { AUDIT_ACTIONS, logSecurityEvent } from "@/graphql/securityAudit";
import { inTransaction } from "@/graphql/transaction";
import { lockUser } from "@/graphql/userLock";
import { connectDB } from "@/lib/mongodb";
import { normalizeEmail } from "@/lib/password";
import { Board } from "@/models/Board";
import { Invitation } from "@/models/Invitation";
import { User } from "@/models/User";

/** The same answer whether it never existed, has ended or belongs to others. */
const invitationNotFound = () =>
  new GraphQLError("This invitation is no longer valid", {
    extensions: { code: "NOT_FOUND" },
  });

/** The filter for open invitations sent to the address of the current user. */
async function ownInvitation(userId: string, invitationId: string) {
  await connectDB();
  const user = await User.findById(userId).lean();
  if (!user) throw invitationNotFound();
  return { _id: invitationId, email: user.email, ...openInvitation() };
}

export const invitationMutations = {
  inviteMember: async (
    _: unknown,
    { boardId, email }: { boardId: string; email: string },
    ctx: GraphQLContext
  ) => {
    const actorId = await requireBoardOwner(ctx, boardId);
    limitAction("invite", actorId);
    validateEmail(email);
    const normalizedEmail = normalizeEmail(email);

    // Looks only at members, whom the owner can see anyway. Whether any other
    // address has an account must not show in the answer.
    const board = await Board.findById(boardId).lean();
    const isMember = await User.exists({
      _id: { $in: board?.memberIds ?? [] },
      email: normalizedEmail,
    });
    if (isMember) {
      throw new GraphQLError("This person is already a member", {
        extensions: { code: "BAD_USER_INPUT" },
      });
    }

    const invitation = await saveInvitation(boardId, normalizedEmail, actorId);
    await logSecurityEvent({
      boardId,
      actorId,
      action: AUDIT_ACTIONS.MEMBER_INVITED,
      targetType: "invitation",
      targetId: invitation.id,
    });
    return invitation;
  },

  cancelInvitation: async (
    _: unknown,
    { invitationId }: { invitationId: string },
    ctx: GraphQLContext
  ) => {
    requireAuth(ctx);
    await connectDB();
    const invitation = await Invitation.findById(invitationId).lean();
    if (!invitation) throw invitationNotFound();
    const boardId = invitation.boardId.toString();
    const actorId = await requireBoardOwner(ctx, boardId);

    const { modifiedCount } = await Invitation.updateOne(
      { _id: invitationId, status: "pending" },
      { status: "cancelled" }
    );
    if (modifiedCount === 0) throw invitationNotFound();
    await logSecurityEvent({
      boardId,
      actorId,
      action: AUDIT_ACTIONS.INVITATION_CANCELLED,
      targetType: "invitation",
      targetId: invitationId,
    });
    return true;
  },

  acceptInvitation: async (
    _: unknown,
    { invitationId }: { invitationId: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    limitAction("answerInvitation", userId);
    const filter = await ownInvitation(userId, invitationId);

    const board = await inTransaction(async (session) => {
      await lockUser(userId, session);
      const invitation = await Invitation.findOneAndUpdate(
        filter,
        { status: "accepted" },
        { session }
      );
      if (!invitation) throw invitationNotFound();
      const joined = await Board.findOneAndUpdate(
        { _id: invitation.boardId },
        { $addToSet: { memberIds: userId } },
        { session, returnDocument: "after" }
      );
      if (!joined) throw invitationNotFound();
      return joined;
    });

    broadcastMembersChanged(ctx, board.id);
    await logSecurityEvent({
      boardId: board.id,
      actorId: userId,
      action: AUDIT_ACTIONS.INVITATION_ACCEPTED,
      targetType: "invitation",
      targetId: invitationId,
    });
    return board;
  },

  declineInvitation: async (
    _: unknown,
    { invitationId }: { invitationId: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    limitAction("answerInvitation", userId);
    const invitation = await Invitation.findOneAndUpdate(
      await ownInvitation(userId, invitationId),
      { status: "declined" }
    );
    if (!invitation) throw invitationNotFound();

    const boardId = invitation.boardId.toString();
    broadcastMembersChanged(ctx, boardId);
    await logSecurityEvent({
      boardId,
      actorId: userId,
      action: AUDIT_ACTIONS.INVITATION_DECLINED,
      targetType: "invitation",
      targetId: invitationId,
    });
    return true;
  },
};
