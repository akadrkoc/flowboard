import { io, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from "vitest";
import { getFreePort, startAppServer } from "../support/appServer";
import { HttpClient } from "../support/httpClient";

const PASSWORD = "a-decent-passphrase";

describe("socket connections to the compiled server", () => {
  let server: Awaited<ReturnType<typeof startAppServer>>;
  let owner: HttpClient;
  let stranger: HttpClient;
  let boardId: string;
  let nextIp = 1;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    server = await startAppServer({
      mongoUri: inject("mongoUri"),
      port: await getFreePort(),
      publicUrl: "https://flowboard.test",
      trustedProxyHops: 1,
    });
    const signUp = async (name: string, ip: string) => {
      const client = new HttpClient(server.url, ip);
      await client.register(`${name}@socket.example`, PASSWORD);
      await client.login(`${name}@socket.example`, PASSWORD);
      return client;
    };
    owner = await signUp("owner", "192.0.2.1");
    stranger = await signUp("stranger", "192.0.2.2");
    const { data } = await owner.graphql(`mutation { createBoard(name: "B") { id } }`);
    boardId = data.createBoard.id;
  });
  afterEach(() => sockets.splice(0).forEach((socket) => socket.close()));
  afterAll(() => server?.stop());

  function open(cookie: string, ip = `198.51.100.${nextIp++}`): Socket {
    const socket = io(server.url, {
      forceNew: true,
      reconnection: false,
      transports: ["websocket"],
      extraHeaders: { Cookie: cookie, "X-Forwarded-For": ip },
    });
    sockets.push(socket);
    return socket;
  }

  /** Resolves to "connected" or to the reason the server gave. */
  const outcome = (socket: Socket) =>
    new Promise<string>((resolve) => {
      socket.once("connect", () => resolve("connected"));
      socket.once("connect_error", (err) => resolve(err.message));
    });

  /** The message of the server's next "error" event. */
  const nextError = (socket: Socket) =>
    new Promise<string>((resolve) =>
      socket.once("error", (data: { message: string }) => resolve(data.message))
    );

  it("accepts a valid session and rejects missing or forged ones", async () => {
    expect(await outcome(open(owner.cookieHeader))).toBe("connected");
    expect(await outcome(open(""))).toBe("Authentication required");
    expect(
      await outcome(open("__Secure-next-auth.session-token=forged"))
    ).toBe("Authentication failed");
  });

  it("does not let a stranger join a board", async () => {
    const socket = open(stranger.cookieHeader);
    await outcome(socket);
    const error = nextError(socket);
    socket.emit("join-board", boardId);
    expect(await error).toBe("Not a member of this board");
  });

  it("lets a member join and rejects malformed board IDs", async () => {
    const socket = open(owner.cookieHeader);
    await outcome(socket);
    const errors: string[] = [];
    socket.on("error", (data: { message: string }) => errors.push(data.message));
    socket.emit("join-board", boardId);
    // Membership needs a database lookup, so give a rejection time to arrive.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(errors).toEqual([]);

    const error = nextError(socket);
    socket.emit("join-board", "abc");
    expect(await error).toBe("Invalid board ID");
  });

  it("limits connection attempts to 30 per IP and minute", async () => {
    const results: string[] = [];
    for (let i = 0; i < 31; i++) results.push(await outcome(open("", "192.0.2.99")));
    expect(results.slice(0, 30)).toEqual(Array(30).fill("Authentication required"));
    expect(results[30]).toBe("Too many connection attempts");
  });
});
