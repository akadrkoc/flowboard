import { Board } from "@/models/Board";
import { User } from "@/models/User";
import { Column } from "@/models/Column";
import { Card } from "@/models/Card";
import type { GraphQLContext } from "@/app/api/graphql/route";
import { requireBoardMember } from "@/graphql/auth";

export const typeResolvers = {
  Board: {
    id: (parent: { _id: string }) => parent._id.toString(),
    columns: async (
      parent: { _id: string },
      _: unknown,
      ctx: GraphQLContext
    ) => {
      const boardId = parent._id.toString();
      await requireBoardMember(ctx, boardId);

      const columns = await Column.find({ boardId: parent._id })
        .sort({ order: 1 })
        .lean();
      return columns;
    },
  },

  Column: {
    id: (parent: { _id: string }) => parent._id.toString(),
    cards: async (
      parent: { _id: string; boardId: { toString(): string } },
      _: unknown,
      ctx: GraphQLContext
    ) => {
      const boardId = parent.boardId.toString();
      await requireBoardMember(ctx, boardId);

      const cards = await Card.find({ columnId: parent._id, deletedAt: null })
        .sort({ order: 1, _id: 1 })
        .lean();
      return cards;
    },
  },

  Card: {
    id: (parent: { _id: string }) => parent._id.toString(),
    columnId: (parent: { columnId: string }) => parent.columnId.toString(),
    boardId: (parent: { boardId: string }) => parent.boardId.toString(),
    assigneeId: (parent: { assigneeId?: { toString(): string } | null }) =>
      parent.assigneeId ? parent.assigneeId.toString() : null,
    createdAt: (parent: { createdAt?: Date | string | null }) =>
      parent.createdAt instanceof Date
        ? parent.createdAt.toISOString()
        : (parent.createdAt ?? null),
    completedAt: (parent: { completedAt?: Date | string | null }) =>
      parent.completedAt instanceof Date
        ? parent.completedAt.toISOString()
        : (parent.completedAt ?? null),
    deletedAt: (parent: { deletedAt?: Date | string | null }) =>
      parent.deletedAt instanceof Date
        ? parent.deletedAt.toISOString()
        : (parent.deletedAt ?? null),
  },

  User: {
    id: (parent: { _id: string }) => parent._id.toString(),
  },

  Invitation: {
    id: (parent: { _id: string }) => parent._id.toString(),
    expiresAt: (parent: { expiresAt: Date }) => parent.expiresAt.toISOString(),
    // Only the board owner and the invited person ever get an invitation.
    boardName: async (parent: { boardId: string }) =>
      (await Board.findById(parent.boardId).lean())?.name ?? "Deleted board",
    invitedByName: async (parent: { invitedBy: string }) =>
      (await User.findById(parent.invitedBy).lean())?.name ?? "Deleted user",
  },

  Sprint: {
    id: (parent: { _id: string }) => parent._id.toString(),
    startDate: (parent: { startDate: Date }) => parent.startDate.toISOString(),
    endDate: (parent: { endDate: Date }) => parent.endDate.toISOString(),
    boardId: (parent: { boardId: string }) => parent.boardId.toString(),
  },

  Comment: {
    id: (parent: { _id: string }) => parent._id.toString(),
    cardId: (parent: { cardId: string }) => parent.cardId.toString(),
    authorId: (parent: { authorId?: { toString(): string } }) =>
      parent.authorId ? parent.authorId.toString() : null,
    createdAt: (parent: { createdAt?: Date | string | null }) =>
      parent.createdAt instanceof Date
        ? parent.createdAt.toISOString()
        : (parent.createdAt ?? new Date().toISOString()),
  },

  Subtask: {
    id: (parent: { _id: string }) => parent._id.toString(),
    cardId: (parent: { cardId: string }) => parent.cardId.toString(),
  },
};
