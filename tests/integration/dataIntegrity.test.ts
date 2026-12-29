import { ApolloServer } from "@apollo/server";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphQLContext } from "@/app/api/graphql/route";
import { createApolloOptions } from "@/graphql/apolloOptions";
import { connectDB } from "@/lib/mongodb";
import { Activity } from "@/models/Activity";
import { AuditLog } from "@/models/AuditLog";
import { Board } from "@/models/Board";
import { Card } from "@/models/Card";
import { Column } from "@/models/Column";
import { Sprint } from "@/models/Sprint";
import { User } from "@/models/User";

const realtime = vi.hoisted(() => ({ broadcastToBoard: vi.fn(), revokeBoardAccess: vi.fn() }));
vi.mock("@/lib/realtime", () => realtime);

const server = new ApolloServer<GraphQLContext>(createApolloOptions());

describe("data integrity of mutations", () => {
  let owner: string;
  let board: string;
  /** Column IDs: To Do, In Progress, Review, Done. */
  let columns: string[];

  /** Runs one mutation and returns its result, or its error code. */
  async function run(call: string) {
    const { body } = await server.executeOperation(
      { query: `mutation { result: ${call} }` },
      { contextValue: { userId: owner } }
    );
    if (body.kind !== "single") throw new Error("Expected a single result");
    const { data, errors } = body.singleResult;
    return {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      data: data?.result as any,
      code: errors ? errors[0].extensions?.code : "OK",
    };
  }

  async function ok(call: string) {
    const { data, code } = await run(call);
    expect(code).toBe("OK");
    return data;
  }

  const addCard = async (title: string, column = columns[0]): Promise<string> =>
    (await ok(`createCard(columnId: "${column}", input: { title: "${title}" }) { id }`)).id;
  const move = (card: string, column: string, index: number) =>
    run(`moveCard(cardId: "${card}", toColumnId: "${column}", newIndex: ${index}) { id }`);
  const remove = (card: string) => ok(`deleteCard(cardId: "${card}")`);
  const idList = (ids: string[]) => `[${ids.map((id) => `"${id}"`).join(", ")}]`;

  /** Titles in order; also checks that the orders are exactly 0..n-1. */
  async function titles(column = columns[0]): Promise<string[]> {
    const cards = await Card.find({ columnId: column, deletedAt: null }).sort({ order: 1 });
    expect(cards.map((card) => card.order)).toEqual(cards.map((_, i) => i));
    return cards.map((card) => card.title);
  }

  const events = () => realtime.broadcastToBoard.mock.calls.map(([name]) => name);
  const completedAt = async (card: string) => (await Card.findById(card))!.completedAt;

  /** Everything stored, to prove that a failed mutation changed nothing. */
  async function dump(): Promise<string> {
    const models = [Activity, AuditLog, Board, Card, Column, Sprint];
    return JSON.stringify(
      await Promise.all(models.map((model) => model.find().sort({ _id: 1 }).lean()))
    );
  }

  beforeAll(async () => {
    await connectDB();
    await Sprint.init(); // the unique index must exist
  });
  beforeEach(async () => {
    const collections = await mongoose.connection.db!.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
    owner = (await User.create({ name: "Ada", email: "ada@example.com", provider: "credentials" }))
      .id;
    const created = await ok(`createBoard(name: "Board") { id columns { id } }`);
    board = created.id;
    columns = created.columns.map((column: { id: string }) => column.id);
    realtime.broadcastToBoard.mockClear();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await server.stop();
    await mongoose.disconnect();
  });

  describe("card order", () => {
    it("ignores deleted cards when cards are added and moved", async () => {
      const a = await addCard("A");
      await addCard("B");
      await remove(await addCard("C"));
      await addCard("D");
      expect(await titles()).toEqual(["A", "B", "D"]);
      expect((await move(a, columns[0], 2)).code).toBe("OK");
      expect(await titles()).toEqual(["B", "D", "A"]);
    });

    it("repairs duplicate orders left by earlier versions", async () => {
      const ids = [await addCard("A"), await addCard("B"), await addCard("C")];
      await Card.updateMany({}, { order: 1 });
      await move(ids[2], columns[0], 0);
      expect(await titles()).toEqual(["C", "A", "B"]);
    });

    it("keeps all of 8 simultaneous moves", async () => {
      const ids: string[] = [];
      for (let i = 0; i < 8; i++) ids.push(await addCard(`${i}`));
      const results = await Promise.all(ids.map((id, i) => move(id, columns[1], i)));
      expect(results.map((result) => result.code)).toEqual(Array(8).fill("OK"));
      expect((await titles(columns[1])).sort()).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
      expect(await titles()).toEqual([]);
    });

    it("gives simultaneously added cards different places", async () => {
      await Promise.all(["A", "B", "C", "D", "E"].map((title) => addCard(title)));
      expect((await titles()).sort()).toEqual(["A", "B", "C", "D", "E"]);
    });

    it("treats a repeated delete as done", async () => {
      await addCard("A");
      const b = await addCard("B");
      await addCard("C");
      await addCard("D");
      for (let i = 0; i < 3; i++) expect(await remove(b)).toBe(true);
      expect(await titles()).toEqual(["A", "C", "D"]);
      expect(events().filter((name) => name === "card-deleted")).toHaveLength(1);
    });
  });

  describe("deleted cards", () => {
    it("cannot be changed", async () => {
      const card = await addCard("A");
      const subtask = (await ok(`addSubtask(cardId: "${card}", title: "S") { id }`)).id;
      await remove(card);
      const before = await dump();
      for (const call of [
        `updateCard(cardId: "${card}", input: { title: "X" }) { id }`,
        `moveCard(cardId: "${card}", toColumnId: "${columns[1]}", newIndex: 0) { id }`,
        `moveCards(cardIds: ["${card}"], toColumnId: "${columns[1]}") { id }`,
        `addComment(cardId: "${card}", text: "X") { id }`,
        `addSubtask(cardId: "${card}", title: "X") { id }`,
        `toggleSubtask(subtaskId: "${subtask}") { id }`,
        `updateSubtask(subtaskId: "${subtask}", title: "X") { id }`,
        `deleteSubtask(subtaskId: "${subtask}")`,
      ]) {
        expect([call, (await run(call)).code]).toEqual([call, "NOT_FOUND"]);
      }
      expect(await dump()).toBe(before);
    });

    it("return to the first column when theirs is gone", async () => {
      await addCard("A");
      const old = await addCard("Old", columns[1]);
      await remove(old);
      // Older versions deleted the column without looking at deleted cards.
      await Column.deleteOne({ _id: columns[1] });
      const restored = await ok(`restoreCard(cardId: "${old}") { columnId }`);
      expect(restored.columnId).toBe(columns[0]);
      expect(await titles()).toEqual(["A", "Old"]);
    });
  });

  describe("completion date", () => {
    it("follows the last column for new, moved and restored cards", async () => {
      const done = await addCard("Done", columns[3]);
      const open = await addCard("Open");
      const finishedAt = await completedAt(done);
      expect(finishedAt).toBeInstanceOf(Date);
      expect(await completedAt(open)).toBeNull();

      await remove(done);
      await ok(`restoreCard(cardId: "${done}") { id }`);
      // Undoing a delete does not change when the work was finished.
      expect(await completedAt(done)).toEqual(finishedAt);

      await move(done, columns[1], 0);
      expect(await completedAt(done)).toBeNull();
      await move(open, columns[3], 0);
      expect(await completedAt(open)).toBeInstanceOf(Date);
    });

    it("is cleared when a restored card is no longer in the last column", async () => {
      const card = await addCard("A", columns[3]);
      await remove(card);
      await ok(`addColumn(boardId: "${board}", name: "Archive") { id }`);
      await ok(`restoreCard(cardId: "${card}") { id }`);
      expect(await completedAt(card)).toBeNull();
    });
  });

  describe("deleteColumn", () => {
    it("moves its cards, including deleted ones, to the first column", async () => {
      await addCard("A");
      const done = await addCard("Done", columns[3]);
      const deleted = await addCard("Deleted", columns[3]);
      await remove(deleted);
      await ok(`deleteColumn(columnId: "${columns[3]}")`);
      expect(await titles()).toEqual(["A", "Done"]);
      expect(await completedAt(done)).toBeNull();
      expect((await Card.findById(deleted))!.columnId.toString()).toBe(columns[0]);
      expect((await Board.findById(board))!.columnIds.map(String)).toEqual(columns.slice(0, 3));
    });

    it("never deletes the last column, even with simultaneous requests", async () => {
      await addCard("A", columns[2]);
      const results = await Promise.all(
        columns.map((column) => run(`deleteColumn(columnId: "${column}")`))
      );
      expect(results.map((result) => result.code).sort()).toEqual([
        "BAD_USER_INPUT",
        "OK",
        "OK",
        "OK",
      ]);
      const [left] = await Column.find({ boardId: board });
      expect(await titles(left.id)).toEqual(["A"]);
    });
  });

  describe("bulk actions", () => {
    it("moves cards to the end in the given order", async () => {
      const [a, b, c] = [await addCard("A"), await addCard("B"), await addCard("C")];
      const x = await addCard("X", columns[3]);
      await addCard("Y", columns[3]);
      realtime.broadcastToBoard.mockClear();
      const moved = await ok(
        `moveCards(cardIds: ${idList([c, x, a, c])}, toColumnId: "${columns[3]}") { id order columnId completedAt }`
      );
      // X is there already and keeps its place.
      expect(await titles(columns[3])).toEqual(["X", "Y", "C", "A"]);
      expect(await titles()).toEqual(["B"]);
      expect(moved.map((card: { id: string }) => card.id)).toEqual([c, x, a]);
      expect(await completedAt(a)).toBeInstanceOf(Date);
      expect(await completedAt(b)).toBeNull();
      expect(realtime.broadcastToBoard.mock.calls.map(([, data]) => data)).toMatchObject([
        { cardId: c, newIndex: 2 },
        { cardId: a, newIndex: 3 },
      ]);
    });

    it("deletes cards in one step and accepts already deleted ones", async () => {
      const [a, , c] = [await addCard("A"), await addCard("B"), await addCard("C")];
      await remove(a);
      expect(await ok(`deleteCards(cardIds: ${idList([a, c])})`)).toBe(true);
      expect(await titles()).toEqual(["B"]);
    });

    it("restores deleted cards to their columns in the given order", async () => {
      const [a, , c] = [await addCard("A"), await addCard("B"), await addCard("C")];
      const x = await addCard("X", columns[3]);
      await ok(`deleteCards(cardIds: ${idList([a, c, x])})`);
      realtime.broadcastToBoard.mockClear();
      const restored = await ok(`restoreCards(cardIds: ${idList([c, x, a])}) { id }`);
      expect(restored.map((card: { id: string }) => card.id)).toEqual([c, x, a]);
      expect(await titles()).toEqual(["B", "C", "A"]);
      expect(await titles(columns[3])).toEqual(["X"]);
      expect(events()).toEqual(Array(3).fill("card-created"));
      // One card that is not deleted stops the whole request.
      await remove(a);
      expect((await run(`restoreCards(cardIds: ${idList([a, c])}) { id }`)).code).toBe(
        "BAD_USER_INPUT"
      );
      expect(await titles()).toEqual(["B", "C"]);
    });

    it("rejects the whole request when one card is not allowed", async () => {
      const a = await addCard("A");
      const other = await ok(`createBoard(name: "Other") { columns { id } }`);
      const foreign = await addCard("F", other.columns[0].id);
      const missing = new mongoose.Types.ObjectId().toString();
      const before = await dump();
      const cases: [string[], string][] = [
        [[a, foreign], "BAD_USER_INPUT"],
        [[a, missing], "NOT_FOUND"],
        [[], "BAD_USER_INPUT"],
        [Array(101).fill(a), "BAD_USER_INPUT"],
        [["nope"], "BAD_USER_INPUT"],
      ];
      for (const [ids, code] of cases) {
        const target = `toColumnId: "${columns[1]}"`;
        expect((await run(`moveCards(cardIds: ${idList(ids)}, ${target}) { id }`)).code).toBe(code);
        expect((await run(`deleteCards(cardIds: ${idList(ids)})`)).code).toBe(code);
      }
      const toOther = `moveCards(cardIds: ["${a}"], toColumnId: "${other.columns[0].id}") { id }`;
      expect((await run(toOther)).code).toBe("FORBIDDEN");
      expect(await dump()).toBe(before);
    });
  });

  describe("sprints", () => {
    const create = (name: string) =>
      run(
        `createSprint(boardId: "${board}", name: "${name}", startDate: "2026-03-01", endDate: "2026-03-14") { id startDate endDate }`
      );

    it("returns dates as ISO strings", async () => {
      expect((await create("S")).data).toMatchObject({
        startDate: "2026-03-01T00:00:00.000Z",
        endDate: "2026-03-14T00:00:00.000Z",
      });
    });

    it("leaves exactly one active after 6 simultaneous starts", async () => {
      const results = await Promise.all(["1", "2", "3", "4", "5", "6"].map(create));
      expect(results.map((result) => result.code)).toEqual(Array(6).fill("OK"));
      expect(await Sprint.countDocuments({ boardId: board })).toBe(6);
      expect(await Sprint.countDocuments({ boardId: board, isActive: true })).toBe(1);
    });

    it("has an index that forbids a second active sprint", async () => {
      await create("S");
      const second = {
        boardId: board,
        name: "T",
        startDate: new Date(),
        endDate: new Date(),
        isActive: true,
      };
      await expect(Sprint.create(second)).rejects.toMatchObject({ code: 11000 });
    });

    it("can be completed twice without a second event or audit entry", async () => {
      const { id } = (await create("S")).data;
      realtime.broadcastToBoard.mockClear();
      for (let i = 0; i < 2; i++) {
        expect(await ok(`completeSprint(sprintId: "${id}") { isActive }`)).toEqual({
          isActive: false,
        });
      }
      expect(events()).toEqual(["sprints-changed"]);
      expect(await AuditLog.countDocuments({ action: "sprint.completed" })).toBe(1);
    });
  });

  describe("a failure in the middle", () => {
    let first: string;

    /** Each step fails after the mutation has already written something. */
    const failing: [string, () => void, () => Promise<string>][] = [
      [
        "moveCard",
        () => failOnCall(Card, "bulkSave", 2),
        async () => `moveCard(cardId: "${first}", toColumnId: "${columns[1]}", newIndex: 0) { id }`,
      ],
      [
        "deleteCard",
        () => failOnCall(Card, "bulkSave", 2),
        async () => `deleteCard(cardId: "${first}")`,
      ],
      [
        "deleteColumn",
        () => failOnCall(Board, "updateOne", 2),
        async () => `deleteColumn(columnId: "${columns[0]}")`,
      ],
      [
        "addColumn",
        () => failOnCall(Board, "updateOne", 2),
        async () => `addColumn(boardId: "${board}", name: "New") { id }`,
      ],
      [
        "createBoard",
        () => failOnCall(Column, "insertMany", 1),
        async () => `createBoard(name: "New") { id }`,
      ],
      [
        "createSprint",
        () => failOnCall(Sprint, "create", 1),
        async () => {
          await Sprint.create({
            boardId: board,
            name: "Old",
            startDate: new Date(),
            endDate: new Date(),
            isActive: true,
          });
          return `createSprint(boardId: "${board}", name: "New", startDate: "2026-03-01", endDate: "2026-03-14") { id }`;
        },
      ],
    ];

    /** Makes one static model method fail on its nth call. */
    function failOnCall(model: object, method: string, nth: number) {
      const target = model as Record<string, (...args: unknown[]) => unknown>;
      const original = target[method].bind(model);
      let calls = 0;
      vi.spyOn(target, method).mockImplementation((...args) => {
        if (++calls === nth) throw new Error("Injected failure");
        return original(...args);
      });
    }

    it.each(failing)("%s changes nothing and sends no event", async (_, breakIt, prepare) => {
      first = await addCard("A");
      await addCard("B");
      const call = await prepare();
      realtime.broadcastToBoard.mockClear();
      const before = await dump();
      breakIt();
      expect((await run(call)).code).not.toBe("OK");
      vi.restoreAllMocks();
      expect(await dump()).toBe(before);
      expect(realtime.broadcastToBoard).not.toHaveBeenCalled();
    });
  });
});
