import type { GraphQLContext } from "@/app/api/graphql/route";
import { broadcastToBoard } from "@/lib/realtime";
import type { Card } from "@/types/board";
import type { RealtimeComment } from "@/types/realtime";

type CardDoc = {
  _id: { toString(): string };
  title: string;
  description?: string;
  labels: string[];
  priority: Card["priority"];
  dueDate?: string;
  storyPoints: number;
  assigneeId?: { toString(): string } | null;
  assigneeInitials: string;
  assigneeColor: string;
  columnId: { toString(): string };
  order: number;
  completedAt?: Date | string | null;
  createdAt?: Date | string | null;
};

type CommentDoc = {
  _id: { toString(): string };
  text: string;
  cardId: { toString(): string };
  authorId?: { toString(): string } | null;
  authorName: string;
  authorImage?: string | null;
  createdAt?: Date | string | null;
};

function toIso(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : value;
}

export function toRealtimeCard(card: CardDoc): Card {
  return {
    id: card._id.toString(),
    title: card.title,
    description: card.description || "",
    labels: card.labels || [],
    priority: card.priority,
    dueDate: card.dueDate || "",
    storyPoints: card.storyPoints,
    assigneeId: card.assigneeId ? card.assigneeId.toString() : null,
    assigneeInitials: card.assigneeInitials || "",
    assigneeColor: card.assigneeColor || "bg-gray-500",
    columnId: card.columnId.toString(),
    order: card.order,
    completedAt: toIso(card.completedAt),
    createdAt: toIso(card.createdAt),
  };
}

export function toRealtimeComment(comment: CommentDoc): RealtimeComment {
  return {
    id: comment._id.toString(),
    text: comment.text,
    cardId: comment.cardId.toString(),
    authorId: comment.authorId ? comment.authorId.toString() : null,
    authorName: comment.authorName,
    authorImage: comment.authorImage ?? undefined,
    createdAt: toIso(comment.createdAt) ?? new Date().toISOString(),
  };
}

export function cardUpdatesFromSanitized(
  sanitized: Record<string, unknown>
): Partial<Card> {
  const updates: Record<string, unknown> = {};
  if ("title" in sanitized) updates.title = sanitized.title;
  if ("description" in sanitized) {
    updates.description = sanitized.description ?? "";
  }
  if ("labels" in sanitized) updates.labels = sanitized.labels;
  if ("priority" in sanitized) updates.priority = sanitized.priority;
  if ("dueDate" in sanitized) updates.dueDate = sanitized.dueDate ?? "";
  if ("storyPoints" in sanitized) updates.storyPoints = sanitized.storyPoints;
  if ("assigneeId" in sanitized) {
    updates.assigneeId = sanitized.assigneeId ?? null;
    updates.assigneeInitials = sanitized.assigneeInitials ?? "";
    updates.assigneeColor = sanitized.assigneeColor ?? "bg-gray-500";
  }
  return updates;
}

/** The request behind a change; its own tab already shows the result. */
type Origin = Pick<GraphQLContext, "socketId">;

export function broadcastCardMoved(
  origin: Origin,
  boardId: string,
  cardId: string,
  toColumnId: string,
  newIndex: number
): void {
  broadcastToBoard(
    "card-moved",
    { boardId, cardId, toColumnId, newIndex },
    origin.socketId
  );
}

export function broadcastCardCreated(
  origin: Origin,
  boardId: string,
  card: CardDoc
): void {
  broadcastToBoard(
    "card-created",
    { boardId, card: toRealtimeCard(card) },
    origin.socketId
  );
}

export function broadcastCardUpdated(
  origin: Origin,
  boardId: string,
  cardId: string,
  sanitized: Record<string, unknown>
): void {
  broadcastToBoard(
    "card-updated",
    { boardId, cardId, updates: cardUpdatesFromSanitized(sanitized) },
    origin.socketId
  );
}

export function broadcastCardDeleted(
  origin: Origin,
  boardId: string,
  cardId: string
): void {
  broadcastToBoard("card-deleted", { boardId, cardId }, origin.socketId);
}

export function broadcastColumnAdded(
  origin: Origin,
  boardId: string,
  columnId: string,
  name: string
): void {
  broadcastToBoard(
    "column-added",
    { boardId, column: { id: columnId, title: name, cards: [] } },
    origin.socketId
  );
}

export function broadcastColumnRenamed(
  origin: Origin,
  boardId: string,
  columnId: string,
  name: string
): void {
  broadcastToBoard("column-renamed", { boardId, columnId, name }, origin.socketId);
}

export function broadcastColumnDeleted(
  origin: Origin,
  boardId: string,
  columnId: string
): void {
  broadcastToBoard("column-deleted", { boardId, columnId }, origin.socketId);
}

export function broadcastCommentAdded(
  origin: Origin,
  boardId: string,
  cardId: string,
  comment: CommentDoc
): void {
  broadcastToBoard(
    "comment-added",
    { boardId, cardId, comment: toRealtimeComment(comment) },
    origin.socketId
  );
}

export function broadcastSubtasksChanged(
  origin: Origin,
  boardId: string,
  cardId: string
): void {
  broadcastToBoard("subtasks-changed", { boardId, cardId }, origin.socketId);
}

export function broadcastSprintsChanged(origin: Origin, boardId: string): void {
  broadcastToBoard("sprints-changed", { boardId }, origin.socketId);
}

/** After a change to the board itself, such as its name or owner. */
export function broadcastBoardChanged(origin: Origin, boardId: string): void {
  broadcastToBoard("board-changed", { boardId }, origin.socketId);
}

export function broadcastMembersChanged(origin: Origin, boardId: string): void {
  broadcastToBoard("members-changed", { boardId }, origin.socketId);
}
