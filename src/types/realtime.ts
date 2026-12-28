import type { Card, Column } from "./board";

// The single definition of all live events, shared by server and browser.

export interface RealtimeComment {
  id: string;
  text: string;
  cardId: string;
  authorId: string | null;
  authorName: string;
  authorImage?: string;
  createdAt: string;
}

/** Events sent to everyone who has a board open. */
export interface BoardEvents {
  "card-moved": {
    boardId: string;
    cardId: string;
    toColumnId: string;
    newIndex: number;
  };
  "card-created": { boardId: string; card: Card };
  "card-updated": { boardId: string; cardId: string; updates: Partial<Card> };
  "card-deleted": { boardId: string; cardId: string };
  "column-added": { boardId: string; column: Column };
  "column-renamed": { boardId: string; columnId: string; name: string };
  "column-deleted": { boardId: string; columnId: string };
  "comment-added": { boardId: string; cardId: string; comment: RealtimeComment };
  // These carry no content; clients reload the list, which checks access again.
  "subtasks-changed": { boardId: string; cardId: string };
  "sprints-changed": { boardId: string };
  "members-changed": { boardId: string };
  /** Sent only to the tabs of the user who lost access. */
  "board-access-revoked": { boardId: string };
}

export type BoardEventName = keyof BoardEvents;

export type ServerToClientEvents = {
  [Name in BoardEventName]: (data: BoardEvents[Name]) => void;
} & {
  error: (data: { message: string }) => void;
};

export type JoinResult = "joined" | "forbidden" | "invalid" | "limit" | "error";

export interface ClientToServerEvents {
  "join-board": (boardId: string, ack?: (result: JoinResult) => void) => void;
  "leave-board": (boardId: string) => void;
}

export interface SocketData {
  userId: string;
  /** When the session ends, in milliseconds since the epoch. */
  expiresAt: number;
}

/**
 * Connection errors starting with this are temporary, so the browser tries
 * again later. After any other rejection it gives up.
 */
export const RETRYABLE_ERROR_PREFIX = "Too many";

/** Tells the API which tab made a change, so that tab gets no event about it. */
export const SOCKET_ID_HEADER = "x-socket-id";
