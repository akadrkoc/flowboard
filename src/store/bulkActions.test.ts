import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Card } from "@/types/board";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/graphqlFetch", () => ({
  graphqlFetch: mocks.fetch,
  hasPendingMutations: () => false,
}));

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

const cardIds = () =>
  useBoardStore.getState().columns.map((column) => column.cards.map((c) => c.id));

/** The variables of all requests that call the given mutation. */
const requests = (mutation: string) =>
  mocks.fetch.mock.calls
    .filter(([query]) => query.includes(` ${mutation}(`))
    .map(([, variables]) => variables);

const select = (...ids: string[]) =>
  useBoardStore.setState({
    selectMode: true,
    selectedCardIds: Object.fromEntries(ids.map((id) => [id, true])),
  });

describe("bulk actions in the store", () => {
  beforeEach(() => {
    mocks.fetch.mockReset().mockResolvedValue({});
    useBoardStore.setState({
      ...useBoardStore.getInitialState(),
      boardId: "board",
      columns: [
        { id: "todo", title: "To Do", cards: ["a", "b", "c"].map((id) => card(id, "todo")) },
        { id: "done", title: "Done", cards: [card("x", "done", "2026-01-01")] },
      ],
    });
  });

  it("moves all selected cards with one request", () => {
    select("c", "x", "a");
    useBoardStore.getState().bulkMoveSelected("done");
    expect(cardIds()).toEqual([["b"], ["x", "c", "a"]]);
    expect(requests("moveCards")).toEqual([{ cardIds: ["c", "x", "a"], toColumnId: "done" }]);
    expect(requests("moveCard")).toEqual([]);
    expect(useBoardStore.getState().selectMode).toBe(false);
  });

  it("deletes all selected cards with one request", () => {
    select("a", "c");
    useBoardStore.getState().bulkDeleteSelected();
    expect(cardIds()).toEqual([["b"], ["x"]]);
    expect(requests("deleteCards")).toEqual([{ cardIds: ["a", "c"] }]);
    expect(requests("deleteCard")).toEqual([]);
  });

  it("splits a selection above the server's limit", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `n${i}`);
    useBoardStore.setState({
      columns: [
        { id: "todo", title: "To Do", cards: ids.map((id) => card(id, "todo")) },
        { id: "done", title: "Done", cards: [] },
      ],
    });
    select(...ids);
    useBoardStore.getState().bulkMoveSelected("done");
    await vi.waitFor(() => expect(requests("moveCards")).toHaveLength(2));
    expect(requests("moveCards").flatMap((variables) => variables.cardIds)).toEqual(ids);
  });

  it("shows the server's board when a request fails", async () => {
    mocks.fetch.mockImplementation(async (query: string) => {
      if (query.includes(" moveCards(")) throw new Error("Rejected");
      if (query.includes("query GetBoard("))
        return {
          board: {
            ownerId: "o",
            columns: [{ id: "todo", name: "To Do", cards: [card("a", "todo")] }],
          },
        };
      return {};
    });
    select("a", "b");
    useBoardStore.getState().bulkMoveSelected("done");
    await vi.waitFor(() => expect(cardIds()).toEqual([["a"]]));
    expect(useBoardStore.getState().errors.map((e) => e.message)).toEqual(["Rejected"]);
  });

  it("keeps the active sprint when an older one is completed again", async () => {
    const sprint = (id: string, isActive: boolean) => ({
      id,
      name: id,
      startDate: "",
      endDate: "",
      isActive,
    });
    const active = sprint("new", true);
    useBoardStore.setState({ activeSprint: active, sprints: [active, sprint("old", false)] });
    await useBoardStore.getState().completeSprint("old");
    expect(useBoardStore.getState().activeSprint).toEqual(active);
  });

  it("clears the completion date of cards from a deleted last column", () => {
    useBoardStore.setState(({ columns: [todo, done] }) => ({
      columns: [todo, { id: "review", title: "Review", cards: [] }, done],
    }));
    useBoardStore.getState().deleteColumn("done");
    const moved = useBoardStore.getState().columns[0].cards.find((c) => c.id === "x")!;
    expect(moved.completedAt).toBeUndefined();
  });

  it("takes over the completion date of a card added to the last column", async () => {
    mocks.fetch.mockResolvedValue({
      createCard: { id: "new", order: 1, completedAt: "2026-02-02" },
    });
    const { id, columnId, order, ...fields } = card("new", "done");
    void id;
    void order;
    useBoardStore.getState().addCard(columnId, fields);
    await vi.waitFor(() => expect(cardIds()[1]).toEqual(["x", "new"]));
    expect(useBoardStore.getState().columns[1].cards[1].completedAt).toBe("2026-02-02");
  });
});
