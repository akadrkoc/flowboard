import { GraphQLError } from "graphql";
import { connectDB } from "@/lib/mongodb";
import { Board } from "@/models/Board";
import { Column } from "@/models/Column";
import { Card } from "@/models/Card";
import { Comment } from "@/models/Comment";
import { Subtask } from "@/models/Subtask";
import { User } from "@/models/User";
import { Sprint } from "@/models/Sprint";
import type { GraphQLContext } from "@/app/api/graphql/route";
import {
  requireAuth,
  requireBoardMember,
  requireBoardOwner,
  sanitizeCardInput,
  validateName,
  validateEmail,
  validateDateRange,
} from "@/graphql/auth";
import { applyAssigneeInput } from "@/graphql/assigneeInput";
import { getActorFromUserId, logActivity } from "@/graphql/activityLog";
import {
  insertCard,
  lockBoard,
  moveCardsToColumn,
  removeColumn,
  softDeleteCards,
  undeleteCards,
} from "@/graphql/cardOrder";
import { inTransaction } from "@/graphql/transaction";
import {
  assertRemoveMemberAllowed,
  isBoardMemberUser,
} from "@/graphql/memberAuth";
import {
  AUDIT_ACTIONS,
  logSecurityEvent,
} from "@/graphql/securityAudit";
import {
  broadcastCardCreated,
  broadcastCardDeleted,
  broadcastCardMoved,
  broadcastCardUpdated,
  broadcastColumnAdded,
  broadcastColumnDeleted,
  broadcastColumnRenamed,
  broadcastCommentAdded,
  broadcastMembersChanged,
  broadcastSprintsChanged,
  broadcastSubtasksChanged,
} from "@/graphql/realtimeBroadcast";
import { revokeBoardAccess } from "@/lib/realtime";

const MAX_BULK_CARDS = 100;

/** Finds a card for a change. Deleted cards can only be restored. */
async function findActiveCard(cardId: string) {
  const card = await Card.findOne({ _id: cardId, deletedAt: null });
  if (!card)
    throw new GraphQLError("Card not found", {
      extensions: { code: "NOT_FOUND" },
    });
  return card;
}

/** Checks a target column for cards of the given board. */
async function requireTargetColumn(columnId: string, boardId: string) {
  const column = await Column.findById(columnId);
  if (!column) {
    throw new GraphQLError("Target column not found", {
      extensions: { code: "NOT_FOUND" },
    });
  }
  if (column.boardId.toString() !== boardId) {
    throw new GraphQLError("Cannot move card across boards", {
      extensions: { code: "FORBIDDEN" },
    });
  }
  return column;
}

/**
 * Checks the card list of a bulk mutation: a sensible number of existing cards,
 * all on one board that the user belongs to.
 */
async function requireBulkCards(ctx: GraphQLContext, cardIds: string[]) {
  requireAuth(ctx);
  if (cardIds.length === 0 || cardIds.length > MAX_BULK_CARDS) {
    throw new GraphQLError(`Select between 1 and ${MAX_BULK_CARDS} cards`, {
      extensions: { code: "BAD_USER_INPUT" },
    });
  }
  await connectDB();

  const ids = [...new Set(cardIds)];
  const cards = await Card.find({ _id: { $in: ids } }).lean();
  if (cards.length !== ids.length) {
    throw new GraphQLError("Card not found", {
      extensions: { code: "NOT_FOUND" },
    });
  }
  const boardIds = [...new Set(cards.map((card) => card.boardId.toString()))];
  for (const boardId of boardIds) await requireBoardMember(ctx, boardId);
  if (boardIds.length > 1) {
    throw new GraphQLError("All cards must be on the same board", {
      extensions: { code: "BAD_USER_INPUT" },
    });
  }
  return { ids, boardId: boardIds[0] as string };
}

async function logCardsMoved(
  userId: string,
  cardIds: string[],
  columnName: string
): Promise<void> {
  const actor = await getActorFromUserId(userId);
  await Promise.all(
    cardIds.map((cardId) =>
      logActivity({
        cardId,
        type: "status_changed",
        text: `Moved to ${columnName}`,
        actorId: userId,
        actorName: actor.actorName,
        actorImage: actor.actorImage,
      })
    )
  );
}

export const mutationResolvers = {
  createBoard: async (
    _: unknown,
    { name }: { name: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    validateName(name, "Board name");
    await connectDB();

    return inTransaction(async (session) => {
      const board = new Board({
        name: name.trim(),
        ownerId: userId,
        memberIds: [userId],
      });
      const defaultColumns = ["To Do", "In Progress", "Review", "Done"];
      const columns = await Column.insertMany(
        defaultColumns.map((colName, i) => ({
          name: colName,
          boardId: board._id,
          order: i,
        })),
        { session }
      );
      board.columnIds = columns.map((c) => c._id);
      await board.save({ session });
      return board;
    });
  },

  createCard: async (
    _: unknown,
    {
      columnId,
      input,
    }: { columnId: string; input: Record<string, unknown> },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    // CardInput is shared with updateCard, so the schema cannot require a title.
    if (input.title === undefined) {
      throw new GraphQLError("Title is required", {
        extensions: { code: "BAD_USER_INPUT" },
      });
    }
    await connectDB();

    const column = await Column.findById(columnId);
    if (!column)
      throw new GraphQLError("Column not found", {
        extensions: { code: "NOT_FOUND" },
      });

    await requireBoardMember(ctx, column.boardId.toString());
    let sanitized = sanitizeCardInput(input);
    sanitized = await applyAssigneeInput(
      sanitized,
      column.boardId.toString()
    );

    const boardId = column.boardId.toString();
    const card = await inTransaction((session) =>
      insertCard(boardId, columnId, sanitized, session)
    );
    broadcastCardCreated(ctx, boardId, card);

    const actor = await getActorFromUserId(userId);
    await logActivity({
      cardId: card._id.toString(),
      type: "created",
      text: "Created this task",
      actorId: userId,
      actorName: actor.actorName,
      actorImage: actor.actorImage,
    });

    return card;
  },

  moveCard: async (
    _: unknown,
    {
      cardId,
      toColumnId,
      newIndex,
    }: { cardId: string; toColumnId: string; newIndex: number },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    await connectDB();

    const card = await findActiveCard(cardId);
    const boardId = card.boardId.toString();
    await requireBoardMember(ctx, boardId);
    const toColumn = await requireTargetColumn(toColumnId, boardId);

    const { card: movedCard, changedColumn } = await inTransaction(
      async (session) => {
        const before = await Card.findById(cardId).session(session).lean();
        const { cards } = await moveCardsToColumn(
          boardId,
          [cardId],
          toColumnId,
          newIndex,
          session
        );
        return {
          card: cards[0],
          changedColumn: before?.columnId.toString() !== toColumnId,
        };
      }
    );

    broadcastCardMoved(ctx, boardId, cardId, toColumnId, movedCard.order);
    if (changedColumn) await logCardsMoved(userId, [cardId], toColumn.name);

    return movedCard;
  },

  moveCards: async (
    _: unknown,
    { cardIds, toColumnId }: { cardIds: string[]; toColumnId: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    const { ids, boardId } = await requireBulkCards(ctx, cardIds);
    const toColumn = await requireTargetColumn(toColumnId, boardId);

    const { cards, moved } = await inTransaction((session) =>
      moveCardsToColumn(boardId, ids, toColumnId, undefined, session)
    );

    // Sent in order: each card lands behind the one before it.
    for (const card of moved) {
      broadcastCardMoved(ctx, boardId, card.id, toColumnId, card.order);
    }
    await logCardsMoved(
      userId,
      moved.map((card) => card.id),
      toColumn.name
    );

    return cards;
  },

  updateCard: async (
    _: unknown,
    {
      cardId,
      input,
    }: { cardId: string; input: Record<string, unknown> },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    await connectDB();

    const existingCard = await findActiveCard(cardId);
    await requireBoardMember(ctx, existingCard.boardId.toString());
    let sanitized = sanitizeCardInput(input);
    const boardId = existingCard.boardId.toString();
    const hadAssigneeChange = "assigneeId" in sanitized;
    const oldAssignee = existingCard.assigneeId?.toString() ?? null;

    sanitized = await applyAssigneeInput(sanitized, boardId);

    if (Object.keys(sanitized).length === 0) {
      return existingCard;
    }

    const card = await Card.findOneAndUpdate(
      { _id: cardId, deletedAt: null },
      sanitized,
      { returnDocument: "after" }
    ).lean();
    // Deleted since it was read above.
    if (!card)
      throw new GraphQLError("Card not found", {
        extensions: { code: "NOT_FOUND" },
      });

    broadcastCardUpdated(ctx, boardId, cardId, sanitized);

    if (hadAssigneeChange) {
      const newAssignee =
        sanitized.assigneeId === null || sanitized.assigneeId === undefined
          ? null
          : String(sanitized.assigneeId);

      if (oldAssignee !== newAssignee) {
        const actor = await getActorFromUserId(userId);
        if (!newAssignee) {
          await logActivity({
            cardId,
            type: "assignee_changed",
            text: "Unassigned this task",
            actorId: userId,
            actorName: actor.actorName,
            actorImage: actor.actorImage,
          });
        } else {
          const assignee = await User.findById(newAssignee).lean();
          const name = assignee
            ? (assignee as { name: string }).name
            : "member";
          await logActivity({
            cardId,
            type: "assignee_changed",
            text: `Assigned to ${name}`,
            actorId: userId,
            actorName: actor.actorName,
            actorImage: actor.actorImage,
          });
        }
      }
    }

    return card;
  },

  deleteCard: async (
    _: unknown,
    { cardId }: { cardId: string },
    ctx: GraphQLContext
  ) => {
    requireAuth(ctx);
    await connectDB();

    const card = await Card.findById(cardId);
    if (!card)
      throw new GraphQLError("Card not found", {
        extensions: { code: "NOT_FOUND" },
      });

    await requireBoardMember(ctx, card.boardId.toString());

    const boardId = card.boardId.toString();
    const deleted = await inTransaction((session) =>
      softDeleteCards(boardId, [cardId], session)
    );
    // Empty when the card was deleted before; then there is nothing to announce.
    if (deleted.length > 0) broadcastCardDeleted(ctx, boardId, cardId);

    return true;
  },

  deleteCards: async (
    _: unknown,
    { cardIds }: { cardIds: string[] },
    ctx: GraphQLContext
  ) => {
    const { ids, boardId } = await requireBulkCards(ctx, cardIds);

    const deleted = await inTransaction((session) =>
      softDeleteCards(boardId, ids, session)
    );
    for (const card of deleted) broadcastCardDeleted(ctx, boardId, card.id);

    return true;
  },

  restoreCard: async (
    _: unknown,
    { cardId }: { cardId: string },
    ctx: GraphQLContext
  ) => {
    requireAuth(ctx);
    await connectDB();

    const card = await Card.findById(cardId);
    if (!card)
      throw new GraphQLError("Card not found", {
        extensions: { code: "NOT_FOUND" },
      });

    await requireBoardMember(ctx, card.boardId.toString());

    const boardId = card.boardId.toString();
    const [restored] = await inTransaction((session) =>
      undeleteCards(boardId, [cardId], session)
    );
    broadcastCardCreated(ctx, boardId, restored);

    return restored;
  },

  restoreCards: async (
    _: unknown,
    { cardIds }: { cardIds: string[] },
    ctx: GraphQLContext
  ) => {
    const { ids, boardId } = await requireBulkCards(ctx, cardIds);

    const restored = await inTransaction((session) =>
      undeleteCards(boardId, ids, session)
    );
    for (const card of restored) broadcastCardCreated(ctx, boardId, card);

    return restored;
  },

  addColumn: async (
    _: unknown,
    { boardId, name }: { boardId: string; name: string },
    ctx: GraphQLContext
  ) => {
    const userId = await requireBoardOwner(ctx, boardId);
    validateName(name, "Column name");
    await connectDB();

    const column = await inTransaction(async (session) => {
      await lockBoard(boardId, session);
      const lastColumn = await Column.findOne({ boardId })
        .sort({ order: -1 })
        .session(session)
        .lean();
      const [created] = await Column.create(
        [
          {
            name: name.trim(),
            boardId,
            order: lastColumn ? lastColumn.order + 1 : 0,
          },
        ],
        { session }
      );
      await Board.updateOne(
        { _id: boardId },
        { $push: { columnIds: created._id } },
        { session }
      );
      return created;
    });

    broadcastColumnAdded(ctx, boardId, column._id.toString(), column.name);

    await logSecurityEvent({
      boardId,
      actorId: userId,
      action: AUDIT_ACTIONS.COLUMN_ADDED,
      targetType: "column",
      targetId: column._id.toString(),
      details: column.name,
    });

    return column;
  },

  renameColumn: async (
    _: unknown,
    { columnId, name }: { columnId: string; name: string },
    ctx: GraphQLContext
  ) => {
    validateName(name, "Column name");
    await connectDB();

    const col = await Column.findById(columnId);
    if (!col)
      throw new GraphQLError("Column not found", {
        extensions: { code: "NOT_FOUND" },
      });

    const userId = await requireBoardOwner(ctx, col.boardId.toString());

    const column = await Column.findByIdAndUpdate(
      columnId,
      { name: name.trim() },
      { returnDocument: "after" }
    ).lean();

    broadcastColumnRenamed(
      ctx,
      col.boardId.toString(),
      columnId,
      (column as { name: string }).name
    );

    await logSecurityEvent({
      boardId: col.boardId.toString(),
      actorId: userId,
      action: AUDIT_ACTIONS.COLUMN_RENAMED,
      targetType: "column",
      targetId: columnId,
      details: (column as { name: string }).name,
    });

    return column;
  },

  deleteColumn: async (
    _: unknown,
    { columnId }: { columnId: string },
    ctx: GraphQLContext
  ) => {
    await connectDB();

    const column = await Column.findById(columnId);
    if (!column)
      throw new GraphQLError("Column not found", {
        extensions: { code: "NOT_FOUND" },
      });

    const userId = await requireBoardOwner(ctx, column.boardId.toString());
    const columnName = column.name;

    await inTransaction((session) =>
      removeColumn(column.boardId.toString(), columnId, session)
    );

    broadcastColumnDeleted(ctx, column.boardId.toString(), columnId);

    await logSecurityEvent({
      boardId: column.boardId.toString(),
      actorId: userId,
      action: AUDIT_ACTIONS.COLUMN_DELETED,
      targetType: "column",
      targetId: columnId,
      details: columnName,
    });

    return true;
  },

  inviteMember: async (
    _: unknown,
    { boardId, email }: { boardId: string; email: string },
    ctx: GraphQLContext
  ) => {
    const actorId = await requireBoardOwner(ctx, boardId);
    validateEmail(email);
    await connectDB();

    const normalizedEmail = email.trim().toLowerCase();

    const board = await Board.findById(boardId);
    if (!board)
      throw new GraphQLError("Board not found", {
        extensions: { code: "NOT_FOUND" },
      });

    const user = await User.findOne({ email: normalizedEmail }).lean();
    if (!user) {
      throw new GraphQLError("Unable to invite user", {
        extensions: { code: "BAD_USER_INPUT" },
      });
    }

    const userId = (user as { _id: { toString(): string } })._id.toString();
    if (
      !board.memberIds
        .map((id: { toString(): string }) => id.toString())
        .includes(userId)
    ) {
      board.memberIds.push(userId as unknown as (typeof board.memberIds)[0]);
      await board.save();
      broadcastMembersChanged(ctx, boardId);
    }

    await logSecurityEvent({
      boardId,
      actorId,
      action: AUDIT_ACTIONS.MEMBER_INVITED,
      targetType: "user",
      targetId: userId,
      details: normalizedEmail,
    });

    return board;
  },

  removeMember: async (
    _: unknown,
    { boardId, userId: targetUserId }: { boardId: string; userId: string },
    ctx: GraphQLContext
  ) => {
    const currentUserId = requireAuth(ctx);
    await connectDB();

    const board = await Board.findById(boardId);
    if (!board)
      throw new GraphQLError("Board not found", {
        extensions: { code: "NOT_FOUND" },
      });

    const ownerId = board.ownerId.toString();
    const memberIds = board.memberIds.map((id: { toString(): string }) =>
      id.toString()
    );

    assertRemoveMemberAllowed({
      currentUserId,
      targetUserId,
      ownerId,
      isCurrentUserMember: isBoardMemberUser(
        currentUserId,
        ownerId,
        memberIds
      ),
    });

    board.memberIds = board.memberIds.filter(
      (id: { toString(): string }) => id.toString() !== targetUserId
    );
    await board.save();
    revokeBoardAccess(boardId, targetUserId);
    broadcastMembersChanged(ctx, boardId);

    await logSecurityEvent({
      boardId,
      actorId: currentUserId,
      action: AUDIT_ACTIONS.MEMBER_REMOVED,
      targetType: "user",
      targetId: targetUserId,
    });

    return board;
  },

  createSprint: async (
    _: unknown,
    {
      boardId,
      name,
      startDate,
      endDate,
    }: {
      boardId: string;
      name: string;
      startDate: string;
      endDate: string;
    },
    ctx: GraphQLContext
  ) => {
    const userId = await requireBoardOwner(ctx, boardId);
    validateName(name, "Sprint name");
    validateDateRange(startDate, endDate);
    await connectDB();

    const sprint = await inTransaction(async (session) => {
      await lockBoard(boardId, session);
      await Sprint.updateMany(
        { boardId, isActive: true },
        { isActive: false },
        { session }
      );
      const [created] = await Sprint.create(
        [
          {
            name: name.trim(),
            boardId,
            startDate: new Date(startDate),
            endDate: new Date(endDate),
            isActive: true,
          },
        ],
        { session }
      );
      return created;
    });
    broadcastSprintsChanged(ctx, boardId);

    await logSecurityEvent({
      boardId,
      actorId: userId,
      action: AUDIT_ACTIONS.SPRINT_CREATED,
      targetType: "sprint",
      targetId: sprint._id.toString(),
      details: sprint.name,
    });

    return sprint;
  },

  completeSprint: async (
    _: unknown,
    { sprintId }: { sprintId: string },
    ctx: GraphQLContext
  ) => {
    await connectDB();

    const sprint = await Sprint.findById(sprintId);
    if (!sprint)
      throw new GraphQLError("Sprint not found", {
        extensions: { code: "NOT_FOUND" },
      });

    const userId = await requireBoardOwner(ctx, sprint.boardId.toString());

    const completed = await Sprint.findOneAndUpdate(
      { _id: sprintId, isActive: true },
      { isActive: false },
      { returnDocument: "after" }
    );
    // Someone completed it already; there is nothing left to do or announce.
    if (!completed) {
      sprint.isActive = false;
      return sprint;
    }
    broadcastSprintsChanged(ctx, sprint.boardId.toString());

    await logSecurityEvent({
      boardId: sprint.boardId.toString(),
      actorId: userId,
      action: AUDIT_ACTIONS.SPRINT_COMPLETED,
      targetType: "sprint",
      targetId: sprintId,
      details: sprint.name,
    });

    return completed;
  },

  addComment: async (
    _: unknown,
    { cardId, text }: { cardId: string; text: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    await connectDB();

    if (!text || typeof text !== "string" || text.trim().length === 0) {
      throw new GraphQLError("Comment text must be non-empty", {
        extensions: { code: "BAD_USER_INPUT" },
      });
    }
    if (text.length > 2000) {
      throw new GraphQLError("Comment text must be at most 2000 characters", {
        extensions: { code: "BAD_USER_INPUT" },
      });
    }

    const card = await findActiveCard(cardId);

    await requireBoardMember(
      ctx,
      (card as { boardId: { toString(): string } }).boardId.toString()
    );

    const user = await User.findById(userId).lean();
    const authorName = user ? (user as { name: string }).name : "Unknown";
    const authorImage = user
      ? (user as { image?: string }).image
      : undefined;

    const comment = await Comment.create({
      text: text.trim(),
      cardId,
      authorId: userId,
      authorName,
      authorImage,
    });

    const boardId = (card as { boardId: { toString(): string } }).boardId.toString();
    broadcastCommentAdded(ctx, boardId, cardId, comment);

    return comment;
  },

  addSubtask: async (
    _: unknown,
    { cardId, title }: { cardId: string; title: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    validateName(title, "Subtask title");
    await connectDB();

    const card = await findActiveCard(cardId);
    await requireBoardMember(ctx, card.boardId.toString());

    const last = await Subtask.findOne({ cardId }).sort({ order: -1 }).lean();
    const nextOrder = last ? (last as { order: number }).order + 1 : 0;

    const subtask = await Subtask.create({
      cardId,
      title: title.trim(),
      order: nextOrder,
    });
    broadcastSubtasksChanged(ctx, card.boardId.toString(), cardId);

    const actor = await getActorFromUserId(userId);
    await logActivity({
      cardId,
      type: "subtask_added",
      text: `Added subtask "${title.trim()}"`,
      actorId: userId,
      actorName: actor.actorName,
      actorImage: actor.actorImage,
    });

    return subtask;
  },

  toggleSubtask: async (
    _: unknown,
    { subtaskId }: { subtaskId: string },
    ctx: GraphQLContext
  ) => {
    const userId = requireAuth(ctx);
    await connectDB();

    const subtask = await Subtask.findById(subtaskId);
    if (!subtask)
      throw new GraphQLError("Subtask not found", {
        extensions: { code: "NOT_FOUND" },
      });

    const card = await findActiveCard(subtask.cardId);
    await requireBoardMember(ctx, card.boardId.toString());

    subtask.completed = !subtask.completed;
    await subtask.save();
    broadcastSubtasksChanged(ctx, card.boardId.toString(), subtask.cardId.toString());

    const actor = await getActorFromUserId(userId);
    await logActivity({
      cardId: subtask.cardId.toString(),
      type: "subtask_completed",
      text: subtask.completed
        ? `Completed "${subtask.title}"`
        : `Reopened "${subtask.title}"`,
      actorId: userId,
      actorName: actor.actorName,
      actorImage: actor.actorImage,
    });

    return subtask;
  },

  updateSubtask: async (
    _: unknown,
    { subtaskId, title }: { subtaskId: string; title: string },
    ctx: GraphQLContext
  ) => {
    requireAuth(ctx);
    validateName(title, "Subtask title");
    await connectDB();

    const subtask = await Subtask.findById(subtaskId);
    if (!subtask)
      throw new GraphQLError("Subtask not found", {
        extensions: { code: "NOT_FOUND" },
      });

    const card = await findActiveCard(subtask.cardId);
    await requireBoardMember(ctx, card.boardId.toString());

    subtask.title = title.trim();
    await subtask.save();
    broadcastSubtasksChanged(ctx, card.boardId.toString(), subtask.cardId.toString());
    return subtask;
  },

  deleteSubtask: async (
    _: unknown,
    { subtaskId }: { subtaskId: string },
    ctx: GraphQLContext
  ) => {
    requireAuth(ctx);
    await connectDB();

    const subtask = await Subtask.findById(subtaskId);
    if (!subtask)
      throw new GraphQLError("Subtask not found", {
        extensions: { code: "NOT_FOUND" },
      });

    const card = await findActiveCard(subtask.cardId);
    await requireBoardMember(ctx, card.boardId.toString());

    await Subtask.findByIdAndDelete(subtaskId);
    broadcastSubtasksChanged(ctx, card.boardId.toString(), subtask.cardId.toString());
    return true;
  },
};
