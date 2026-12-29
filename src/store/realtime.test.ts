import { EventEmitter } from "events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card } from "@/types/board";

/** Stands in for the browser's Socket.io client. */
class FakeSocket extends EventEmitter {
  connected = true;
  active = true;
  id = "socket-1";
  sent: unknown[][] = [];
  joinResult = "joined";
  connect = vi.fn();

  // The store sends with emit(); tests deliver server events with receive().
  emit(event: string, ...args: unknown[]): boolean {
    this.sent.push([event, args[0]]);
    const ack = args[1];
    if (typeof ack === "function") ack(this.joinResult);
    return true;
  }
  receive(event: string, ...args: unknown[]) {
    super.emit(event, ...args);
  }
}

const mocks = vi.hoisted(() => ({
  socket: null as unknown,
  fetch: vi.fn(),
  goToLogin: vi.fn(),
}));
vi.mock("@/lib/goToLogin", () => ({ goToLogin: mocks.goToLogin }));
vi.mock("@/lib/socket", () => ({ getSocket: () => mocks.socket }));
vi.mock("@/lib/graphqlFetch", () => ({
  graphqlFetch: mocks.fetch,
  hasPendingMutations: () => false,
}));

import { useBoardStore } from "./boardStore";

const card = (id: string, columnId = "todo"): Card => ({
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
});

const cardIds = () =>
  useBoardStore.getState().columns.flatMap((column) => column.cards.map((c) => c.id));

/** A promise that the test settles itself. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const boardAnswer = (...ids: string[]) => ({
  board: {
    ownerId: "owner",
    columns: [{ id: "todo", name: "To Do", cards: ids.map((id) => card(id)) }],
  },
});

describe("live events in the store", () => {
  let socket: FakeSocket;
  let detach: () => void;
  let answerBoard: () => Promise<unknown>;

  beforeEach(() => {
    vi.useFakeTimers();
    socket = new FakeSocket();
    mocks.socket = socket;
    answerBoard = async () => boardAnswer("a");
    mocks.goToLogin.mockClear();
    mocks.fetch.mockReset().mockImplementation(async (query: string) => {
      if (query.includes("query GetBoard(")) return answerBoard();
      return {};
    });
    useBoardStore.setState({
      ...useBoardStore.getInitialState(),
      boardId: "board",
      columns: [{ id: "todo", title: "To Do", cards: [card("a")] }],
    });
    detach = useBoardStore.getState().initSocket();
  });
  afterEach(() => {
    detach();
    vi.useRealTimers();
  });

  it("ignores events of other boards", () => {
    socket.receive("card-created", { boardId: "other", card: card("b") });
    expect(cardIds()).toEqual(["a"]);
    socket.receive("card-created", { boardId: "board", card: card("b") });
    expect(cardIds()).toEqual(["a", "b"]);
  });

  it("attaches listeners once and removes them all", () => {
    const count = () =>
      socket.eventNames().reduce((sum, name) => sum + socket.listenerCount(name), 0);
    const attached = count();
    const detachSecond = useBoardStore.getState().initSocket();
    expect(count()).toBe(attached);
    detachSecond();
    expect(count()).toBe(0);
  });

  it("shows an added card once when its event arrives before the answer", async () => {
    const answer = deferred<unknown>();
    mocks.fetch.mockReturnValueOnce(answer.promise);
    const { id, columnId, order, ...fields } = card("new");
    useBoardStore.getState().addCard(columnId, fields);
    socket.receive("card-created", { boardId: "board", card: card(id) });
    answer.resolve({ createCard: { id, order } });
    await vi.advanceTimersByTimeAsync(0);
    expect(cardIds()).toEqual(["a", "new"]);
  });

  it("shows an added column and comment once in the same situation", async () => {
    const columnAnswer = deferred<unknown>();
    mocks.fetch.mockReturnValueOnce(columnAnswer.promise);
    useBoardStore.getState().addColumn("QA");
    socket.receive("column-added", {
      boardId: "board",
      column: { id: "qa", title: "QA", cards: [] },
    });
    columnAnswer.resolve({ addColumn: { id: "qa" } });

    const comment = { id: "c1", text: "Hi", cardId: "a", authorName: "Ada", createdAt: "" };
    useBoardStore.setState({ commentsByCard: { a: [] }, activityFeedByCard: { a: [] } });
    const commentAnswer = deferred<unknown>();
    mocks.fetch.mockReturnValueOnce(commentAnswer.promise);
    useBoardStore.getState().addComment("a", "Hi");
    socket.receive("comment-added", { boardId: "board", cardId: "a", comment });
    expect(useBoardStore.getState().activityFeedByCard.a.map((i) => i.id)).toEqual([
      "comment-c1",
    ]);
    commentAnswer.resolve({ addComment: comment });
    await vi.advanceTimersByTimeAsync(0);

    expect(useBoardStore.getState().columns.map((c) => c.id)).toEqual(["todo", "qa"]);
    expect(useBoardStore.getState().commentsByCard.a).toHaveLength(1);
  });

  it("rejoins and reloads the board after a reconnect", async () => {
    answerBoard = async () => boardAnswer("a", "missed");
    socket.sent = [];
    socket.receive("connect");
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.sent).toEqual([["join-board", "board"]]);
    expect(cardIds()).toEqual(["a", "missed"]);
  });

  it("does not let an outdated reload undo a newer change", async () => {
    await vi.advanceTimersByTimeAsync(0); // the refresh from beforeEach
    const outdated = deferred<unknown>();
    answerBoard = () => outdated.promise;
    socket.receive("connect");
    socket.receive("card-created", { boardId: "board", card: card("b") });
    answerBoard = async () => boardAnswer("a", "b", "c");
    outdated.resolve(boardAnswer("a"));
    await vi.advanceTimersByTimeAsync(0);
    expect(cardIds()).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(500);
    expect(cardIds()).toEqual(["a", "b", "c"]);
  });

  it("closes the board when access is revoked, live or while offline", () => {
    socket.receive("board-access-revoked", { boardId: "board" });
    expect(useBoardStore.getState()).toMatchObject({
      boardId: null,
      columns: [],
      revokedBoardId: "board",
    });

    useBoardStore.setState({ boardId: "board", revokedBoardId: null });
    socket.joinResult = "forbidden";
    socket.receive("connect");
    expect(useBoardStore.getState().revokedBoardId).toBe("board");
  });

  it("retries after temporary rejections only", async () => {
    socket.active = false;
    socket.receive("connect_error", new Error("Authentication failed"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.connect).not.toHaveBeenCalled();
    expect(mocks.goToLogin).toHaveBeenCalledTimes(1);
    for (const message of ["Too many connections", "Temporarily unavailable"]) {
      socket.connect.mockClear();
      socket.receive("connect_error", new Error(message));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(socket.connect).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps trying when the session was renewed in another tab", async () => {
    socket.active = false;
    mocks.fetch.mockResolvedValue({ me: { id: "owner" } });
    socket.receive("connect_error", new Error("Authentication failed"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    expect(mocks.goToLogin).not.toHaveBeenCalled();
  });

  it("loads the board and the list again when the board itself changed", async () => {
    mocks.fetch.mockClear();
    socket.receive("board-changed", { boardId: "board" });
    await vi.advanceTimersByTimeAsync(0);
    const queries = mocks.fetch.mock.calls.map(([query]) => query as string);
    expect(queries.some((q) => q.includes("query GetBoard("))).toBe(true);
    expect(queries.some((q) => q.includes("query GetBoards "))).toBe(true);
  });
});
