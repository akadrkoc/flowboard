import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@/types/realtime";

export type BoardSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: BoardSocket | null = null;

export function getSocket(): BoardSocket {
  if (!socket) {
    socket = io({
      path: "/socket.io",
      transports: ["websocket", "polling"],
      withCredentials: true,
    });
  }
  return socket;
}

/** The ID of the live connection, or undefined when there is none right now. */
export function getConnectedSocketId(): string | undefined {
  return socket?.connected ? socket.id : undefined;
}
