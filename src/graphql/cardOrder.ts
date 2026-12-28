import { GraphQLError } from "graphql";
import type { ClientSession, HydratedDocument } from "mongoose";
import { validateMoveIndex } from "@/graphql/auth";
import { Board } from "@/models/Board";
import { Card, type ICard } from "@/models/Card";
import { Column, type IColumn } from "@/models/Column";

// The only place that changes the order of cards. Every function here must run
// inside a transaction (see transaction.ts). The cards of a column that are not
// deleted are numbered 0..n-1.

type CardDoc = HydratedDocument<ICard>;
type ColumnDoc = HydratedDocument<IColumn>;

const notFound = (what: string) =>
  new GraphQLError(`${what} not found`, { extensions: { code: "NOT_FOUND" } });

const badInput = (message: string) =>
  new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });

/**
 * Transactions only notice each other when they write to the same document.
 * Writing to the board makes changes to its columns or sprints take turns.
 */
export async function lockBoard(
  boardId: string,
  session: ClientSession
): Promise<void> {
  const { matchedCount } = await Board.updateOne(
    { _id: boardId },
    { $inc: { revision: 1 } },
    { session }
  );
  if (matchedCount === 0) throw notFound("Board");
}

/** The same for the cards in the given columns. */
async function lockColumns(
  columnIds: string[],
  session: ClientSession
): Promise<void> {
  await Column.updateMany(
    { _id: { $in: columnIds } },
    { $inc: { revision: 1 } },
    { session }
  );
}

function boardColumns(boardId: string, session: ClientSession): Promise<ColumnDoc[]> {
  return Column.find({ boardId }).sort({ order: 1, _id: 1 }).session(session);
}

function activeCards(columnId: string, session: ClientSession): Promise<CardDoc[]> {
  return Card.find({ columnId, deletedAt: null })
    .sort({ order: 1, _id: 1 })
    .session(session);
}

/** Numbers the cards in the given order and saves those that changed. */
async function saveInOrder(cards: CardDoc[], session: ClientSession): Promise<void> {
  cards.forEach((card, index) => {
    card.order = index;
  });
  const changed = cards.filter((card) => card.isModified());
  if (changed.length > 0) await Card.bulkSave(changed, { session });
}

/**
 * Puts a card into a column. Cards in the last column count as completed; a card
 * that already was keeps its date.
 */
function putIntoColumn(card: CardDoc, column: ColumnDoc, columns: ColumnDoc[]): void {
  const isLast = column.id === columns[columns.length - 1].id;
  card.columnId = column._id;
  card.set("completedAt", isLast ? (card.completedAt ?? new Date()) : null);
}

/** Adds a new card at the end of a column. */
export async function insertCard(
  boardId: string,
  columnId: string,
  fields: Record<string, unknown>,
  session: ClientSession
): Promise<CardDoc> {
  await lockColumns([columnId], session);
  const columns = await boardColumns(boardId, session);
  const column = columns.find((c) => c.id === columnId);
  if (!column) throw notFound("Column");

  const card: CardDoc = new Card({ ...fields, boardId });
  putIntoColumn(card, column, columns);
  await saveInOrder([...(await activeCards(columnId, session)), card], session);
  return card;
}

/**
 * Moves cards to `index` in a column, or to its end without an index. In the
 * latter case, cards that are already in that column stay where they are.
 * Returns all requested cards and those that were actually moved.
 */
export async function moveCardsToColumn(
  boardId: string,
  cardIds: string[],
  toColumnId: string,
  index: number | undefined,
  session: ClientSession
): Promise<{ cards: CardDoc[]; moved: CardDoc[] }> {
  const found: CardDoc[] = await Card.find({
    _id: { $in: cardIds },
    boardId,
    deletedAt: null,
  }).session(session);
  const byId = new Map(found.map((card) => [card.id as string, card]));
  const cards = cardIds.map((id) => {
    const card = byId.get(id);
    if (!card) throw notFound("Card");
    return card;
  });

  const moved =
    index === undefined
      ? cards.filter((card) => card.columnId.toString() !== toColumnId)
      : cards;
  if (moved.length === 0) return { cards, moved };

  const sourceIds = new Set(moved.map((card) => card.columnId.toString()));
  sourceIds.delete(toColumnId);
  await lockColumns([...sourceIds, toColumnId], session);

  const columns = await boardColumns(boardId, session);
  const target = columns.find((column) => column.id === toColumnId);
  if (!target) throw notFound("Target column");

  const movedIds = new Set(moved.map((card) => card.id));
  const present = await activeCards(toColumnId, session);
  const result = present.filter((card) => !movedIds.has(card.id));
  const position =
    index === undefined
      ? result.length
      : validateMoveIndex(index, present.length, result.length < present.length);
  for (const card of moved) {
    // Sorting within a column does not affect completion.
    if (card.columnId.toString() !== toColumnId) putIntoColumn(card, target, columns);
  }
  result.splice(position, 0, ...moved);
  await saveInOrder(result, session);

  for (const columnId of sourceIds) {
    await saveInOrder(await activeCards(columnId, session), session);
  }
  return { cards, moved };
}

/** Marks cards as deleted. Returns only those that were not deleted before. */
export async function softDeleteCards(
  boardId: string,
  cardIds: string[],
  session: ClientSession
): Promise<CardDoc[]> {
  const cards: CardDoc[] = await Card.find({
    _id: { $in: cardIds },
    boardId,
    deletedAt: null,
  }).session(session);
  if (cards.length === 0) return [];

  const columnIds = new Set(cards.map((card) => card.columnId.toString()));
  await lockColumns([...columnIds], session);

  for (const card of cards) card.deletedAt = new Date();
  await Card.bulkSave(cards, { session });
  for (const columnId of columnIds) {
    await saveInOrder(await activeCards(columnId, session), session);
  }
  return cards;
}

/** Brings a deleted card back at the end of its column. */
export async function undeleteCard(
  boardId: string,
  cardId: string,
  session: ClientSession
): Promise<CardDoc> {
  const card: CardDoc | null = await Card.findById(cardId).session(session);
  if (!card) throw notFound("Card");
  if (!card.deletedAt) throw badInput("Card is not deleted");

  const columns = await boardColumns(boardId, session);
  // The card's own column may have been deleted in the meantime.
  const column =
    columns.find((c) => c.id === card.columnId.toString()) ?? columns[0];
  if (!column) throw notFound("Column");
  await lockColumns([column.id], session);

  card.set("deletedAt", null);
  putIntoColumn(card, column, columns);
  await saveInOrder([...(await activeCards(column.id, session)), card], session);
  return card;
}

/** Deletes a column after moving its cards to the end of the first other one. */
export async function removeColumn(
  boardId: string,
  columnId: string,
  session: ClientSession
): Promise<void> {
  await lockBoard(boardId, session);
  const columns = await boardColumns(boardId, session);
  const remaining = columns.filter((column) => column.id !== columnId);
  if (remaining.length === columns.length) throw notFound("Column");
  if (remaining.length === 0) {
    throw badInput("A board must keep at least one column");
  }

  const [target] = remaining;
  await lockColumns([columnId, target.id], session);

  const orphans = await activeCards(columnId, session);
  for (const card of orphans) putIntoColumn(card, target, remaining);
  await saveInOrder([...(await activeCards(target.id, session)), ...orphans], session);
  // Only deleted cards are left. They get their order and date when restored.
  await Card.updateMany({ columnId }, { columnId: target._id }, { session });

  await Column.deleteOne({ _id: columnId }, { session });
  await Board.updateOne(
    { _id: boardId },
    { $pull: { columnIds: columnId } },
    { session }
  );
}
