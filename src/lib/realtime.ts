import type { DefaultEventsMap, Server } from "socket.io";
import type {
  BoardEventName,
  BoardEvents,
  ClientToServerEvents,
  ServerToClientEvents,
  SocketData,
} from "../types/realtime";

export type RealtimeServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>;

// server.ts and the Next.js bundle each load their own copy of this module, so a
// module variable set by one is invisible to the other. globalThis is shared
// (mongodb.ts caches its connection the same way).
const shared = globalThis as typeof globalThis & {
  __flowboardIo?: RealtimeServer;
};

let warnedAboutMissingServer = false;

export const boardRoom = (boardId: string) => `board:${boardId}`;
export const userRoom = (userId: string) => `user:${userId}`;

export function setRealtimeServer(server: RealtimeServer): void {
  shared.__flowboardIo = server;
}

function getServer(): RealtimeServer | undefined {
  const io = shared.__flowboardIo;
  if (!io && process.env.NODE_ENV === "production" && !warnedAboutMissingServer) {
    warnedAboutMissingServer = true;
    console.warn(
      "[realtime] No Socket.io server is registered; live updates are not sent."
    );
  }
  return io;
}

/**
 * Broadcast to all clients in a board room (after a successful GraphQL mutation).
 * `exceptSocketId` is the tab that made the change and already shows it.
 */
export function broadcastToBoard<Name extends BoardEventName>(
  event: Name,
  data: BoardEvents[Name],
  exceptSocketId?: string
): void {
  const io = getServer();
  if (!io) return;
  const room = io.to(boardRoom(data.boardId));
  const target = exceptSocketId ? room.except(exceptSocketId) : room;
  // TypeScript cannot match a generic event name with its payload here; the
  // signature above already guarantees it.
  target.emit(event, ...([data] as never));
}

/** Takes every open tab of a user out of the board room and tells them. */
export function revokeBoardAccess(boardId: string, userId: string): void {
  const io = getServer();
  if (!io) return;
  io.in(userRoom(userId)).socketsLeave(boardRoom(boardId));
  io.to(userRoom(userId)).emit("board-access-revoked", { boardId });
}

/** Tells everyone that a board is gone and empties its room. */
export function closeBoardRoom(boardId: string, exceptSocketId?: string): void {
  broadcastToBoard("board-access-revoked", { boardId }, exceptSocketId);
  getServer()?.in(boardRoom(boardId)).socketsLeave(boardRoom(boardId));
}

/** Closes all connections of a user, after their sessions were ended. */
export function disconnectUser(userId: string): void {
  getServer()?.in(userRoom(userId)).disconnectSockets(true);
}

/**
 * Returns the socket ID a request claims to come from, but only if that socket
 * belongs to the same user. Otherwise anyone could keep events from others.
 */
export function verifySocketId(
  socketId: string | null,
  userId: string | null
): string | undefined {
  if (!socketId || !userId) return undefined;
  const socket = shared.__flowboardIo?.sockets.sockets.get(socketId);
  return socket?.data.userId === userId ? socketId : undefined;
}
