import "./src/lib/productionDefault"; // must stay first
import { loadEnvConfig } from "@next/env";
import { createServer } from "http";
import { parse } from "url";
import next from "next";
import { Server as SocketIOServer, Socket } from "socket.io";
import { decode } from "next-auth/jwt";
import mongoose, { type Model } from "mongoose";
import { validateEnv } from "./src/lib/env";
import { connectDB } from "./src/lib/mongodb";
import { Board, type IBoard } from "./src/models/Board";
import { rateLimit, sweepExpired } from "./src/lib/rateLimit";
import { setRealtimeServer } from "./src/lib/realtime";
import { resolveClientIp, setClientIpHeader } from "./src/lib/clientIp";
import { getBodyRejection } from "./src/lib/requestGuard";

// ts-node does not load .env.local automatically; Next.js does this on app.prepare().
loadEnvConfig(process.cwd());

function failStartup(message: string, err?: unknown): never {
  console.error(`[startup] ${message}`);
  if (err) console.error(err);
  process.exit(1);
}

try {
  validateEnv();
} catch (err) {
  failStartup(
    "Environment validation failed. Check Render env vars: MONGODB_URI, NEXTAUTH_URL, NEXTAUTH_SECRET, TRUSTED_PROXY_HOPS.",
    err
  );
}

const dev = process.env.NODE_ENV !== "production";
const app = next({ dev });
const handle = app.getRequestHandler();

const PORT = parseInt(process.env.PORT || "3000", 10);

async function isBoardMember(
  userId: string,
  boardId: string
): Promise<boolean> {
  if (!mongoose.isValidObjectId(boardId)) return false;

  const board = await (Board as Model<IBoard>).findById(boardId).lean();
  if (!board) return false;

  const isOwner = board.ownerId.toString() === userId;
  const isMember = board.memberIds.some((id: { toString(): string }) =>
    id.toString() === userId
  );
  return isOwner || isMember;
}

async function connectDBWithRetry(
  attempts = 5,
  delayMs = 3000
): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await connectDB();
      console.log("> MongoDB connected");
      return;
    } catch (err) {
      if (attempt === attempts) throw err;
      console.warn(
        `[startup] MongoDB connection attempt ${attempt}/${attempts} failed, retrying in ${delayMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

app.prepare().then(async () => {
  try {
    await connectDBWithRetry();
  } catch (err) {
    failStartup(
      "Failed to connect to MongoDB. Verify MONGODB_URI and allow 0.0.0.0/0 in Atlas Network Access.",
      err
    );
  }

  const httpServer = createServer((req, res) => {
    const parsedUrl = parse(req.url!, true);

    // Temporary aid for finding TRUSTED_PROXY_HOPS (see README). Logs only the
    // number of X-Forwarded-For values, never the addresses.
    if (process.env.LOG_PROXY_HOPS === "1" && parsedUrl.pathname === "/login") {
      const forwardedFor = req.headers["x-forwarded-for"];
      const count = forwardedFor ? String(forwardedFor).split(",").length : 0;
      console.log(`[proxy-hops] X-Forwarded-For values: ${count}`);
    }

    // Applied to every path, not just /api: no page accepts a body, and matching
    // on the path could be sidestepped with an encoded URL such as /%61pi.
    const rejection = getBodyRejection(req.headers);
    if (rejection) {
      res.writeHead(rejection.status, {
        "Content-Type": "application/json",
        Connection: "close", // do not wait for the rest of the body
      });
      res.end(JSON.stringify({ error: rejection.message }));
      return;
    }

    setClientIpHeader(req);
    handle(req, res, parsedUrl);
  });

  const allowedOrigin = process.env.NEXTAUTH_URL || "http://localhost:3000";

  const io = new SocketIOServer(httpServer, {
    path: "/socket.io",
    cors: {
      origin: allowedOrigin,
      credentials: true,
    },
  });

  // Connection-level rate limit: bir IP dakikada en fazla N connect denemesi yapabilir.
  io.use((socket, next) => {
    sweepExpired();
    const ip = resolveClientIp(
      socket.handshake.headers["x-forwarded-for"],
      socket.handshake.address
    );
    const r = rateLimit(`ws-conn:${ip}`, { limit: 30, windowMs: 60_000 });
    if (!r.ok) {
      return next(new Error("Too many connection attempts"));
    }
    next();
  });

  // JWT auth middleware
  io.use(async (socket, next) => {
    try {
      const cookieHeader = socket.handshake.headers.cookie;
      if (!cookieHeader) {
        return next(new Error("Authentication required"));
      }

      // Parse session token from cookies
      const cookies = Object.fromEntries(
        cookieHeader.split(";").map((c) => {
          const [key, ...vals] = c.trim().split("=");
          return [key, vals.join("=")];
        })
      );

      // next-auth uses different cookie names in dev vs prod
      const tokenCookieName = dev
        ? "next-auth.session-token"
        : "__Secure-next-auth.session-token";
      const sessionToken = cookies[tokenCookieName];

      if (!sessionToken) {
        return next(new Error("Authentication required"));
      }

      const secret = process.env.NEXTAUTH_SECRET;
      if (!secret) {
        return next(new Error("Server configuration error"));
      }

      const decoded = await decode({ token: sessionToken, secret });
      if (!decoded || !decoded.userId) {
        return next(new Error("Invalid session"));
      }

      socket.data.userId = decoded.userId as string;
      next();
    } catch {
      next(new Error("Authentication failed"));
    }
  });

  setRealtimeServer(io);

  // Her socket icin event-level sliding window (userId + event ismi bazli).
  function withEventRateLimit<T>(
    socket: Socket,
    event: string,
    handler: (data: T) => void,
    limit = 120
  ) {
    return (data: T) => {
      const userId = socket.data.userId || socket.id;
      const r = rateLimit(`ws-evt:${userId}:${event}`, {
        limit,
        windowMs: 60_000,
      });
      if (!r.ok) {
        socket.emit("error", { message: `Rate limit exceeded for ${event}` });
        return;
      }
      handler(data);
    };
  }

  io.on("connection", (socket) => {
    console.log(
      `[Socket.io] Client connected: ${socket.id} (user: ${socket.data.userId})`
    );

    // Board odasina katil — fail-closed membership check
    socket.on(
      "join-board",
      withEventRateLimit<string>(socket, "join-board", async (boardId) => {
        if (!boardId || !mongoose.isValidObjectId(boardId)) {
          socket.emit("error", { message: "Invalid board ID" });
          return;
        }

        try {
          const userId = socket.data.userId as string;
          const allowed = await isBoardMember(userId, boardId);
          if (!allowed) {
            socket.emit("error", { message: "Not a member of this board" });
            return;
          }
        } catch (err) {
          console.error("[Socket.io] join-board membership check failed:", err);
          socket.emit("error", { message: "Unable to join board" });
          return;
        }

        socket.join(`board:${boardId}`);
        console.log(`[Socket.io] ${socket.id} joined board:${boardId}`);
      })
    );

    socket.on(
      "leave-board",
      withEventRateLimit<string>(socket, "leave-board", (boardId) => {
        if (!boardId || !mongoose.isValidObjectId(boardId)) return;
        socket.leave(`board:${boardId}`);
        console.log(`[Socket.io] ${socket.id} left board:${boardId}`);
      })
    );

    socket.on("disconnect", () => {
      console.log(`[Socket.io] Client disconnected: ${socket.id}`);
    });
  });

  httpServer.listen(PORT, () => {
    console.log(`> Server ready on http://localhost:${PORT}`);
  });
}).catch((err) => {
  failStartup("Next.js failed to start", err);
});
