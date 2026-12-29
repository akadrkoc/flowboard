import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Card } from "@/types/board";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/graphqlFetch", () => ({
  graphqlFetch: mocks.fetch,
  hasPendingMutations: () => false,
}));
vi.mock("@/lib/socket", () => ({ getSocket: () => ({ connected: false }) }));

import { useBoardStore } from "./boardStore";

const card = (id: string, columnId: string, completedAt?: string): Card => ({
  id,
  title: id,
  labels: [],
  priority: "med",
  dueDate: "",
  storyPoints: 1,
  assigneeInitials: "",
  assigneeColor: "",
  columnId,
  order: 0,
  completedAt,
});

const store = () => useBoardStore.getState();
const cardIds = () => store().columns.map((column) => column.cards.map((c) => c.id));

const serverBoard = {
  ownerId: "owner",
  columns: [
    { id: "todo", name: "To Do", cards: [card("a", "todo"), card("b", "todo")] },
    { id: "done", name: "Done", cards: [] },
  ],
};

/** Rejects every mutation; queries return the board as the server has it. */
async function rejectMutations(query: string) {
  if (query.trimStart().startsWith("mutation")) throw new Error("Rejected");
  if (query.includes("query GetBoard(")) return { board: serverBoard };
  if (query.includes("boardMembers(")) return { boardMembers: [{ id: "owner" }, { id: "m" }] };
  return {};
}

beforeEach(() => {
  mocks.fetch.mockReset().mockImplementation(rejectMutations);
  useBoardStore.setState({
    ...useBoardStore.getInitialState(),
    boardId: "board",
    columns: [
      { id: "todo", title: "To Do", cards: [card("a", "todo"), card("b", "todo")] },
      { id: "done", title: "Done", cards: [] },
    ],
    members: [{ id: "owner" }, { id: "m" }] as never,
  });
});

describe("a change the server rejects", () => {
  const changes: [string, () => unknown][] = [
    ["moveCard", () => store().moveCard("a", "done", 0)],
    ["updateCard", () => store().updateCard("a", { title: "X" }).catch(() => {})],
    ["deleteCard", () => store().deleteCard("a")],
    ["renameColumn", () => store().renameColumn("todo", "X")],
    ["deleteColumn", () => store().deleteColumn("todo")],
    ["removeMember", () => store().removeMember("m")],
  ];

  it.each(changes)("%s returns to the server's state", async (_, change) => {
    const before = store().columns;
    change();
    await vi.waitFor(() => {
      expect(store().errors.map((e) => e.message)).toEqual(["Rejected"]);
      expect(store().columns).toMatchObject(
        before.map(({ id, title, cards }) => ({ id, title, cards: cards.map((c) => ({ id: c.id, title: c.title })) }))
      );
      expect(store().members.map((m) => m.id)).toEqual(["owner", "m"]);
      expect(mocks.fetch.mock.calls.some(([q]) => q.includes("query GetBoard("))).toBe(true);
    });
    // Undo would add a card that is still there.
    store().restoreCard();
    expect(cardIds()).toEqual([["a", "b"], []]);
  });

  it("restoreCard removes the card again", async () => {
    mocks.fetch.mockResolvedValueOnce({ deleteCard: true });
    useBoardStore.setState((state) => ({
      columns: [{ ...state.columns[0], cards: [...state.columns[0].cards, card("gone", "todo")] }, state.columns[1]],
    }));
    store().deleteCard("gone");
    store().restoreCard();
    expect(cardIds()[0]).toContain("gone");
    await vi.waitFor(() => expect(cardIds()).toEqual([["a", "b"], []]));
  });
});

it("a cancelled drag keeps the completion date", () => {
  const done = card("x", "done", "2026-01-01");
  useBoardStore.setState(({ columns: [todo, last] }) => ({
    columns: [todo, { ...last, cards: [done] }],
  }));
  store().moveCardLocal("x", "todo", 0);
  store().returnCardLocal(done, 0);
  expect(cardIds()).toEqual([["a", "b"], ["x"]]);
  expect(store().columns[1].cards[0].completedAt).toBe("2026-01-01");
});

describe("undo after a bulk delete", () => {
  it("brings back all cards with one request", async () => {
    mocks.fetch.mockResolvedValue({});
    useBoardStore.setState({ selectMode: true, selectedCardIds: { a: true, b: true } });
    store().bulkDeleteSelected();
    expect(cardIds()).toEqual([[], []]);
    store().restoreCard();
    expect(cardIds()).toEqual([["a", "b"], []]);
    const restores = mocks.fetch.mock.calls.filter(([query]) => query.includes("restoreCard"));
    expect(restores.map(([, variables]) => variables)).toEqual([{ cardIds: ["a", "b"] }]);
  });
});

describe("opening a board", () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("window", { setTimeout });
    vi.stubGlobal("localStorage", {
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    return () => vi.unstubAllGlobals();
  });

  it("fails loudly and forgets the previous board", async () => {
    mocks.fetch.mockRejectedValue(new Error("You are not a member of this board"));
    await expect(store().switchBoard("other")).rejects.toThrow("not a member");
    expect(store()).toMatchObject({ boardId: null, columns: [], loading: false });
    expect(storage.has("flowboard-last-board")).toBe(false);
  });

  it("ignores the answer for a board that is no longer wanted", async () => {
    const answers: Record<string, (value: unknown) => void> = {};
    mocks.fetch.mockImplementation((query: string, variables: { id: string }) =>
      query.includes("query GetBoard(")
        ? new Promise((resolve) => (answers[variables.id] = resolve))
        : Promise.resolve({})
    );
    const first = store().switchBoard("first");
    const second = store().switchBoard("second");
    answers.second({ board: serverBoard });
    answers.first({ board: { ...serverBoard, columns: [] } });
    await Promise.all([first, second]);
    expect(store().boardId).toBe("second");
    expect(cardIds()).toEqual([["a", "b"], []]);
    expect(storage.get("flowboard-last-board")).toBe("second");
  });

  it("reports a failed board list instead of an empty one", async () => {
    mocks.fetch.mockRejectedValue(new Error("Offline"));
    await expect(store().loadBoards()).rejects.toThrow("Offline");
  });
});
