import type { StoreApi } from "zustand";
import type { BoardSocket } from "@/lib/socket";
import { goToLogin } from "@/lib/goToLogin";
import { graphqlFetch } from "@/lib/graphqlFetch";
import {
  isRetryableConnectionError,
  type BoardEventName,
  type BoardEvents,
  type ServerToClientEvents,
} from "@/types/realtime";
import type { BoardState } from "./boardTypes";
import { CHECK_SESSION_QUERY } from "./queries";
import { applyCardMove, mergeColumnOnDelete } from "./helpers";

type SetState = StoreApi<BoardState>["setState"];
type GetState = StoreApi<BoardState>["getState"];

const RETRY_DELAY_MS = 30_000;
/** Long enough to sign in again after changing the password in another tab. */
const RECONNECT_DELAY_MS = 2_000;

/**
 * Joins the room of the loaded board, then reloads the board: changes made
 * between loading and joining, or while offline, were not received as events.
 */
export function joinCurrentBoard(socket: BoardSocket, get: GetState): void {
  const { boardId } = get();
  if (!boardId || !socket.connected) return;

  socket.emit("join-board", boardId, (result) => {
    if (get().boardId !== boardId) return;
    if (result === "joined") get().refreshBoard();
    // Removed while this tab was offline.
    if (result === "forbidden") get().closeRevokedBoard();
  });
}

/** Asks the API, because another tab may have renewed the session cookie. */
async function isSignedIn(): Promise<boolean> {
  try {
    const { me } = await graphqlFetch<{ me: { id: string } | null }>(CHECK_SESSION_QUERY);
    return Boolean(me);
  } catch (err) {
    console.error("Could not check the session:", err);
    return true; // Unknown, so do not send the user away.
  }
}

let detachCurrent: (() => void) | null = null;

/** Attaches all listeners, at most once. Returns a function that removes them. */
export function attachBoardSocketListeners(
  socket: BoardSocket,
  get: GetState,
  set: SetState
): () => void {
  detachCurrent?.();

  const cleanups: (() => void)[] = [];
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  /** Listens to a board event and ignores it unless that board is open. */
  function onBoardEvent<Name extends BoardEventName>(
    event: Name,
    handle: (data: BoardEvents[Name]) => void
  ) {
    const listener = ((data: BoardEvents[Name]) => {
      if (data.boardId === get().boardId) handle(data);
    }) as ServerToClientEvents[Name];
    // The cast is needed because TypeScript cannot resolve a generic event name.
    socket.on(event, listener as never);
    cleanups.push(() => socket.off(event, listener as never));
  }

  function connectLater(delayMs: number) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => socket.connect(), delayMs);
  }

  const onConnect = () => joinCurrentBoard(socket, get);

  const onError = (data: { message?: string }) => {
    if (data?.message) get().pushError(data.message);
  };

  // Socket.io reconnects by itself after a network failure, but not when the
  // server closed or refused the connection.
  const onDisconnect = (reason: string) => {
    // The session behind this connection ended. Try again with the current
    // cookie, which may have been renewed; if not, the server refuses it.
    if (reason === "io server disconnect") connectLater(RECONNECT_DELAY_MS);
  };
  const onConnectError = async (err: Error) => {
    if (socket.active) return; // Socket.io tries again by itself.
    if (isRetryableConnectionError(err.message) || (await isSignedIn())) {
      if (detachCurrent === detach) connectLater(RETRY_DELAY_MS);
    } else {
      goToLogin();
    }
  };

  socket.on("connect", onConnect);
  socket.on("error", onError);
  socket.on("disconnect", onDisconnect);
  socket.on("connect_error", onConnectError);
  cleanups.push(
    () => socket.off("connect", onConnect),
    () => socket.off("error", onError),
    () => socket.off("disconnect", onDisconnect),
    () => socket.off("connect_error", onConnectError),
    () => clearTimeout(retryTimer)
  );

  onBoardEvent("card-moved", (data) => {
    set((state) => {
      const columns = applyCardMove(
        state.columns,
        data.cardId,
        data.toColumnId,
        data.newIndex
      );
      return columns ? { columns } : state;
    });
  });

  onBoardEvent("card-created", ({ card }) => {
    set((state) => {
      const isKnown = state.columns.some((col) =>
        col.cards.some((c) => c.id === card.id)
      );
      if (isKnown) return state;
      return {
        columns: state.columns.map((col) =>
          col.id === card.columnId ? { ...col, cards: [...col.cards, card] } : col
        ),
      };
    });
  });

  onBoardEvent("card-updated", ({ cardId, updates }) => {
    set((state) => ({
      columns: state.columns.map((col) => ({
        ...col,
        cards: col.cards.map((card) =>
          card.id === cardId ? { ...card, ...updates } : card
        ),
      })),
    }));
  });

  onBoardEvent("card-deleted", ({ cardId }) => {
    set((state) => ({
      columns: state.columns.map((col) => ({
        ...col,
        cards: col.cards.filter((c) => c.id !== cardId),
      })),
    }));
  });

  onBoardEvent("column-added", ({ column }) => {
    set((state) => {
      if (state.columns.some((c) => c.id === column.id)) return state;
      return { columns: [...state.columns, column] };
    });
  });

  onBoardEvent("column-renamed", ({ columnId, name }) => {
    set((state) => ({
      columns: state.columns.map((c) =>
        c.id === columnId ? { ...c, title: name } : c
      ),
    }));
  });

  onBoardEvent("column-deleted", ({ columnId }) => {
    set((state) => ({
      columns: mergeColumnOnDelete(state.columns, columnId),
    }));
  });

  onBoardEvent("comment-added", ({ cardId, comment }) => {
    set((state) => {
      const comments = state.commentsByCard[cardId];
      const feed = state.activityFeedByCard[cardId];
      // The feed shows comments under this ID (see the activityFeed resolver).
      const feedId = `comment-${comment.id}`;
      const next: Partial<BoardState> = {};

      if (comments && !comments.some((c) => c.id === comment.id)) {
        next.commentsByCard = {
          ...state.commentsByCard,
          [cardId]: [...comments, comment],
        };
      }
      if (feed && !feed.some((item) => item.id === feedId)) {
        next.activityFeedByCard = {
          ...state.activityFeedByCard,
          [cardId]: [
            {
              id: feedId,
              type: "comment",
              text: comment.text,
              actorName: comment.authorName,
              actorImage: comment.authorImage,
              createdAt: comment.createdAt,
            },
            ...feed,
          ],
        };
      }
      return next;
    });
  });

  onBoardEvent("subtasks-changed", ({ cardId }) => {
    if (get().subtasksByCard[cardId]) get().loadSubtasks(cardId);
  });
  onBoardEvent("sprints-changed", () => get().loadSprints());
  onBoardEvent("members-changed", () => get().loadMembers());
  onBoardEvent("board-changed", () => {
    get().refreshBoard();
    get().loadBoards().catch(() => {}); // The store reports the error.
  });

  onBoardEvent("board-access-revoked", ({ boardId }) => {
    socket.emit("leave-board", boardId);
    get().pushError("You no longer have access to this board");
    get().closeRevokedBoard();
  });

  // The socket outlives this component, so it may already be connected, or it
  // was closed by the server while nobody was listening.
  if (!socket.connected && !socket.active) socket.connect();
  joinCurrentBoard(socket, get);

  const detach = () => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    if (detachCurrent === detach) detachCurrent = null;
  };
  detachCurrent = detach;
  return detach;
}
