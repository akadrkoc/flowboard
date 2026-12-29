import type { Server as HttpServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { decode } from "next-auth/jwt";
import type { Model } from "mongoose";
import { Board, type IBoard } from "../models/Board";
import {
  RETRYABLE_ERROR_PREFIX,
  SERVER_UNAVAILABLE_ERROR,
  type JoinResult,
} from "../types/realtime";
import { resolveClientIp } from "./clientIp";
import { rateLimit, sweepExpired } from "./rateLimit";
import { boardRoom, userRoom, type RealtimeServer } from "./realtime";
import { scheduleAt } from "./scheduleAt";
import { isSessionCurrent } from "./sessionVersion";

type RealtimeSocket = Parameters<Parameters<RealtimeServer["use"]>[0]>[0];

const CONNECTIONS_PER_IP = { limit: 30, windowMs: 60_000 };
const EVENTS_PER_USER = { limit: 120, windowMs: 60_000 };
const MAX_CONNECTIONS_PER_USER = 10;
const MAX_BOARDS_PER_SOCKET = 5;
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

async function isBoardMember(userId: string, boardId: string): Promise<boolean> {
  const board = await (Board as Model<IBoard>).findById(boardId).lean();
  if (!board) return false;
  return [board.ownerId, ...board.memberIds].some((id) => id.toString() === userId);
}

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const cookie of header?.split(";") ?? []) {
    const [key, ...value] = cookie.trim().split("=");
    if (key === name) return value.join("=");
  }
}

export function createSocketServer(httpServer: HttpServer): RealtimeServer {
  const publicUrl = new URL(process.env.NEXTAUTH_URL!);
  // NextAuth picks the cookie name by the protocol of NEXTAUTH_URL, not NODE_ENV.
  const sessionCookie =
    publicUrl.protocol === "https:"
      ? "__Secure-next-auth.session-token"
      : "next-auth.session-token";

  const io: RealtimeServer = new SocketIOServer(httpServer, {
    path: "/socket.io",
    cors: { origin: publicUrl.origin, credentials: true },
    // Browsers do not apply CORS to WebSockets, so other sites are turned away
    // here. This covers the first request of both transports; later ones need
    // the secret session ID from it. Non-browser clients may omit Origin.
    allowRequest: (req, callback) => {
      const { origin } = req.headers;
      callback(null, origin === undefined || origin === publicUrl.origin);
    },
  });

  // Connection-level rate limit: bir IP dakikada en fazla N connect denemesi yapabilir.
  io.use((socket, next) => {
    sweepExpired();
    const ip = resolveClientIp(
      socket.handshake.headers["x-forwarded-for"],
      socket.handshake.address
    );
    const { ok } = rateLimit(`ws-conn:${ip}`, CONNECTIONS_PER_IP);
    next(ok ? undefined : new Error(`${RETRYABLE_ERROR_PREFIX} connection attempts`));
  });

  io.use(async (socket, next) => {
    try {
      const token = readCookie(socket.handshake.headers.cookie, sessionCookie);
      if (!token) return next(new Error("Authentication required"));

      const session = await decode({ token, secret: process.env.NEXTAUTH_SECRET! });
      const userId = session?.userId;
      const expiresAt = Number(session?.exp) * 1000;
      // decode() accepts tokens up to 15 seconds after they expired.
      if (typeof userId !== "string" || !(expiresAt > Date.now())) {
        return next(new Error("Authentication failed"));
      }

      // No await between counting and joining, so parallel connections cannot
      // get past the limit. Socket.io leaves the room again on disconnect.
      const openSockets = io.sockets.adapter.rooms.get(userRoom(userId))?.size ?? 0;
      if (openSockets >= MAX_CONNECTIONS_PER_USER) {
        return next(new Error(`${RETRYABLE_ERROR_PREFIX} connections`));
      }
      const sessionVersion = session?.sessionVersion as number | undefined;
      socket.data = { userId, sessionVersion, expiresAt };
      socket.join(userRoom(userId));

      const isCurrent = await isSessionCurrent(userId, sessionVersion).catch((err) => {
        console.error("[Socket.io] Could not check a session:", err);
        return null;
      });
      if (isCurrent === null) return next(new Error(SERVER_UNAVAILABLE_ERROR));
      next(isCurrent ? undefined : new Error("Authentication failed"));
    } catch {
      next(new Error("Authentication failed"));
    }
  });

  io.on("connection", handleConnection);
  return io;
}

/** Her kullanici icin event-level limit (userId + event ismi bazli). */
function isEventAllowed(socket: RealtimeSocket, event: string): boolean {
  const { ok } = rateLimit(`ws-evt:${socket.data.userId}:${event}`, EVENTS_PER_USER);
  if (!ok) socket.emit("error", { message: `Rate limit exceeded for ${event}` });
  return ok;
}

function handleConnection(socket: RealtimeSocket): void {
  const { userId, expiresAt } = socket.data;
  console.log(`[Socket.io] Client connected: ${socket.id} (user: ${userId})`);

  const cancelExpiry = scheduleAt(expiresAt, () => socket.disconnect(true));

  // Checked again: disconnectUser() cannot reach a socket that is still connecting,
  // so sessions that ended during the first check would be missed.
  isSessionCurrent(userId, socket.data.sessionVersion)
    .catch(() => false)
    .then((isCurrent) => {
      if (!isCurrent) socket.disconnect(true);
    });

  // Boards this tab wants to be in. Joining needs database lookups, and the tab
  // may leave again before they finish.
  const wantedBoards = new Set<string>();

  async function joinBoard(boardId: unknown): Promise<JoinResult> {
    if (!isEventAllowed(socket, "join-board")) return "error";
    // The payload comes from the client and can be anything.
    if (typeof boardId !== "string" || !OBJECT_ID_RE.test(boardId)) {
      socket.emit("error", { message: "Invalid board ID" });
      return "invalid";
    }
    if (!wantedBoards.has(boardId) && wantedBoards.size >= MAX_BOARDS_PER_SOCKET) {
      socket.emit("error", { message: "Too many open boards" });
      return "limit";
    }

    wantedBoards.add(boardId);
    try {
      if (await isBoardMember(userId, boardId)) {
        // The tab may have left the board or closed in the meantime.
        if (!wantedBoards.has(boardId) || !socket.connected) return "error";
        await socket.join(boardRoom(boardId));
        // Checked again: a removal during the first lookup could not take this
        // socket out of a room it was not in yet.
        if (await isBoardMember(userId, boardId)) return "joined";
      }
      leaveBoard(boardId);
      socket.emit("error", { message: "Not a member of this board" });
      return "forbidden";
    } catch (err) {
      console.error("[Socket.io] join-board membership check failed:", err);
      leaveBoard(boardId);
      socket.emit("error", { message: "Unable to join board" });
      return "error";
    }
  }

  function leaveBoard(boardId: string): void {
    wantedBoards.delete(boardId);
    socket.leave(boardRoom(boardId));
  }

  socket.on("join-board", async (boardId, ack) => {
    const result = await joinBoard(boardId);
    if (typeof ack === "function") ack(result);
  });

  socket.on("leave-board", (boardId) => {
    if (isEventAllowed(socket, "leave-board") && typeof boardId === "string") {
      leaveBoard(boardId);
    }
  });

  socket.on("disconnect", () => {
    cancelExpiry();
    console.log(`[Socket.io] Client disconnected: ${socket.id}`);
  });
}
