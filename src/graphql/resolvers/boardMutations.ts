import { GraphQLError } from "graphql";
import type { ClientSession } from "mongoose";
import type { GraphQLContext } from "@/app/api/graphql/route";
import { limitAction } from "@/graphql/actionLimit";
import { requireBoardOwner, validateName } from "@/graphql/auth";
import { broadcastBoardChanged } from "@/graphql/realtimeBroadcast";
import { AUDIT_ACTIONS, logSecurityEvent } from "@/graphql/securityAudit";
import { inTransaction } from "@/graphql/transaction";
import { lockUser } from "@/graphql/userLock";
import { closeBoardRoom } from "@/lib/realtime";
import { Activity } from "@/models/Activity";
import { Board } from "@/models/Board";
import { Card } from "@/models/Card";
import { Column } from "@/models/Column";
import { Comment } from "@/models/Comment";
import { Invitation } from "@/models/Invitation";
import { Sprint } from "@/models/Sprint";
import { Subtask } from "@/models/Subtask";

/** For the rare case that the board changed hands after the owner check. */
const noLongerOwner = () =>
  new GraphQLError("Only the board owner can perform this action", {
    extensions: { code: "FORBIDDEN" },
  });

/** Deletes a board of this owner and everything on it. The audit log stays. */
async function removeBoard(boardId: string, ownerId: string, session: ClientSession) {
  const board = await Board.findOneAndDelete({ _id: boardId, ownerId }, { session });
  if (!board) throw noLongerOwner();

  const cardIds = await Card.find({ boardId }).session(session).distinct("_id");
  const onCards = { cardId: { $in: cardIds } };
  await Comment.deleteMany(onCards, { session });
  await Activity.deleteMany(onCards, { session });
  await Subtask.deleteMany(onCards, { session });
  await Card.deleteMany({ boardId }, { session });
  await Column.deleteMany({ boardId }, { session });
  await Sprint.deleteMany({ boardId }, { session });
  await Invitation.deleteMany({ boardId }, { session });
}

export const boardMutations = {
  renameBoard: async (
    _: unknown,
    { boardId, name }: { boardId: string; name: string },
    ctx: GraphQLContext
  ) => {
    const ownerId = await requireBoardOwner(ctx, boardId);
    limitAction("manageBoard", ownerId);
    validateName(name, "Board name");

    const board = await Board.findOneAndUpdate(
      { _id: boardId, ownerId },
      { name: name.trim() },
      { returnDocument: "after" }
    );
    if (!board) throw noLongerOwner();
    broadcastBoardChanged(ctx, boardId);
    await logSecurityEvent({
      boardId,
      actorId: ownerId,
      action: AUDIT_ACTIONS.BOARD_RENAMED,
      details: board.name,
    });
    return board;
  },

  transferBoard: async (
    _: unknown,
    { boardId, userId: newOwnerId }: { boardId: string; userId: string },
    ctx: GraphQLContext
  ) => {
    const ownerId = await requireBoardOwner(ctx, boardId);
    limitAction("manageBoard", ownerId);

    const board = await inTransaction(async (session) => {
      const current = await Board.findOne({ _id: boardId, ownerId }).session(session);
      if (!current) throw noLongerOwner();
      const memberIds = current.memberIds.map(String);
      if (newOwnerId === ownerId || !memberIds.includes(newOwnerId)) {
        throw new GraphQLError("The new owner must be another member of the board", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }
      await lockUser(newOwnerId, session);
      return Board.findOneAndUpdate(
        { _id: boardId },
        // The old owner stays a member and can leave afterwards.
        { ownerId: newOwnerId, $addToSet: { memberIds: ownerId } },
        { session, returnDocument: "after" }
      );
    });

    broadcastBoardChanged(ctx, boardId);
    await logSecurityEvent({
      boardId,
      actorId: ownerId,
      action: AUDIT_ACTIONS.BOARD_TRANSFERRED,
      targetType: "user",
      targetId: newOwnerId,
    });
    return board;
  },

  deleteBoard: async (
    _: unknown,
    { boardId }: { boardId: string },
    ctx: GraphQLContext
  ) => {
    const ownerId = await requireBoardOwner(ctx, boardId);
    limitAction("manageBoard", ownerId);

    await inTransaction((session) => removeBoard(boardId, ownerId, session));
    closeBoardRoom(boardId, ctx.socketId);
    await logSecurityEvent({
      boardId,
      actorId: ownerId,
      action: AUDIT_ACTIONS.BOARD_DELETED,
    });
    return true;
  },
};
