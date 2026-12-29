import { encode } from "next-auth/jwt";
import { io, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from "vitest";
import { getFreePort, startAppServer } from "../support/appServer";
import { HttpClient } from "../support/httpClient";

// These run against `node dist/server.js` on purpose. The original bug (the API
// and server.ts each had their own copy of the Socket.io instance) only exists
// in the compiled app.

const PASSWORD = "a-decent-passphrase";
const PUBLIC_URL = "https://flowboard.test";
/** Long enough for a wrongly delivered event to arrive. */
const QUIET_MS = 400;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface User {
  id: string;
  email: string;
  client: HttpClient;
}

interface Tab {
  socket: Socket;
  /** Every event received so far, except "error". */
  events: { name: string; data: Record<string, unknown> }[];
  names: () => string[];
}

describe("live updates from the compiled server", () => {
  let server: Awaited<ReturnType<typeof startAppServer>>;
  let nextIp = 1;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    server = await startAppServer({
      mongoUri: inject("mongoUri"),
      port: await getFreePort(),
      publicUrl: PUBLIC_URL,
      trustedProxyHops: 1,
    });
  });
  afterEach(() => sockets.splice(0).forEach((socket) => socket.close()));
  afterAll(() => server?.stop());

  async function signUp(name: string): Promise<User> {
    const email = `${name}-${nextIp}@realtime.example`;
    const client = new HttpClient(server.url, `192.0.2.${nextIp++}`);
    await client.register(email, PASSWORD);
    await client.login(email, PASSWORD);
    const { data } = await client.graphql(`{ me { id } }`);
    return { id: data.me.id, email, client };
  }

  /** A board with an owner and one member. */
  async function createBoard() {
    const owner = await signUp("owner");
    const member = await signUp("member");
    const { data } = await owner.client.graphql(
      `mutation { createBoard(name: "B") { id columns { id } } }`
    );
    const boardId: string = data.createBoard.id;
    const columnId: string = data.createBoard.columns[0].id;
    await owner.client.graphql(
      `mutation { inviteMember(boardId: "${boardId}", email: "${member.email}") { id } }`
    );
    await member.client.acceptInvitation();
    return { owner, member, boardId, columnId };
  }

  function open(cookie: string, options: { origin?: string; polling?: boolean } = {}) {
    const socket = io(server.url, {
      forceNew: true,
      reconnection: false,
      transports: [options.polling ? "polling" : "websocket"],
      extraHeaders: {
        Cookie: cookie,
        "X-Forwarded-For": `198.51.100.${nextIp++ % 250}`,
        ...(options.origin && { Origin: options.origin }),
      },
    });
    sockets.push(socket);
    return socket;
  }

  const outcome = (socket: Socket) =>
    new Promise<string>((resolve) => {
      socket.once("connect", () => resolve("connected"));
      socket.once("connect_error", (err) => resolve(err.message));
    });

  const join = (socket: Socket, boardId: unknown) =>
    socket.timeout(3000).emitWithAck("join-board", boardId) as Promise<string>;

  /** Connects like a browser tab that has the board open. */
  async function openTab(user: User, boardId: string): Promise<Tab> {
    const socket = open(user.client.cookieHeader);
    const events: Tab["events"] = [];
    socket.onAny((name, data) => {
      if (name !== "error") events.push({ name, data });
    });
    expect(await outcome(socket)).toBe("connected");
    expect(await join(socket, boardId)).toBe("joined");
    return { socket, events, names: () => events.map((event) => event.name) };
  }

  const createCard = (user: User, columnId: string, title: string, socketId?: string) =>
    user.client
      .postJson(
        "/api/graphql",
        {
          query: `mutation { createCard(columnId: "${columnId}", input: { title: "${title}" }) { id } }`,
        },
        socketId ? { "X-Socket-Id": socketId } : {}
      )
      .then(async (res) => (await res.json()).data.createCard.id as string);

  it("delivers a new card to another member", async () => {
    const { owner, member, boardId, columnId } = await createBoard();
    const memberTab = await openTab(member, boardId);
    const cardId = await createCard(owner, columnId, "Hello");
    await expect.poll(memberTab.names).toEqual(["card-created"]);
    expect(memberTab.events[0].data).toMatchObject({
      boardId,
      card: { id: cardId, title: "Hello", columnId },
    });
  });

  it("skips only the tab that made the change", async () => {
    const { owner, member, boardId, columnId } = await createBoard();
    const tab = await openTab(owner, boardId);
    const otherTab = await openTab(owner, boardId);
    const memberTab = await openTab(member, boardId);

    await createCard(owner, columnId, "Mine", tab.socket.id);
    await expect.poll(otherTab.names).toEqual(["card-created"]);
    await expect.poll(memberTab.names).toEqual(["card-created"]);
    expect(tab.names()).toEqual([]);

    // Someone else's socket ID must not silence that person.
    await createCard(owner, columnId, "Spoofed", memberTab.socket.id);
    await expect.poll(memberTab.names).toEqual(["card-created", "card-created"]);
  });

  it("stops all tabs of a removed member", async () => {
    const { owner, member, boardId, columnId } = await createBoard();
    const tabs = [await openTab(member, boardId), await openTab(member, boardId)];
    const ownerTab = await openTab(owner, boardId);

    await owner.client.graphql(
      `mutation { removeMember(boardId: "${boardId}", userId: "${member.id}") { id } }`
    );
    for (const tab of tabs) {
      await expect.poll(tab.names).toEqual(["board-access-revoked"]);
      expect(tab.events[0].data).toEqual({ boardId });
    }

    await createCard(owner, columnId, "Secret");
    await expect.poll(ownerTab.names).toEqual(["members-changed", "card-created"]);
    await wait(QUIET_MS);
    for (const tab of tabs) {
      expect(tab.names()).toEqual(["board-access-revoked"]);
      expect(await join(tab.socket, boardId)).toBe("forbidden");
    }
  });

  it("closes a deleted board in every tab", async () => {
    const { owner, member, boardId } = await createBoard();
    const tabs = [await openTab(owner, boardId), await openTab(member, boardId)];
    await owner.client.graphql(`mutation { deleteBoard(boardId: "${boardId}") }`);
    for (const tab of tabs) await expect.poll(tab.names).toEqual(["board-access-revoked"]);
  });

  it("announces subtask, sprint and membership changes", async () => {
    const { owner, member, boardId, columnId } = await createBoard();
    const guest = await signUp("guest");
    const cardId = await createCard(owner, columnId, "Card");
    const tab = await openTab(member, boardId);
    const run = async (mutation: string) =>
      (await owner.client.graphql(`mutation { result: ${mutation} }`)).data.result;

    const subtask = await run(`addSubtask(cardId: "${cardId}", title: "S") { id }`);
    await run(`toggleSubtask(subtaskId: "${subtask.id}") { id }`);
    await run(`updateSubtask(subtaskId: "${subtask.id}", title: "T") { id }`);
    await run(`deleteSubtask(subtaskId: "${subtask.id}")`);
    const sprint = await run(
      `createSprint(boardId: "${boardId}", name: "S", startDate: "2026-01-01", endDate: "2026-01-14") { id }`
    );
    await run(`completeSprint(sprintId: "${sprint.id}") { id }`);
    await run(`inviteMember(boardId: "${boardId}", email: "${guest.email}") { id }`);
    await guest.client.acceptInvitation();
    await run(`renameBoard(boardId: "${boardId}", name: "New") { id }`);

    await expect
      .poll(tab.names)
      .toEqual([
        ...Array(4).fill("subtasks-changed"),
        ...Array(2).fill("sprints-changed"),
        "members-changed",
        "board-changed",
      ]);
    expect(tab.events[0].data).toEqual({ boardId, cardId });
  });

  it("refuses strangers and malformed board IDs", async () => {
    const { boardId } = await createBoard();
    const stranger = await signUp("stranger");
    const socket = open(stranger.client.cookieHeader);
    await outcome(socket);
    expect(await join(socket, boardId)).toBe("forbidden");
    for (const payload of ["abc", "twelve-chars", [boardId], { $ne: null }, 42, null]) {
      expect(await join(socket, payload)).toBe("invalid");
    }
  });

  it("does not stay in a board that was left while joining", async () => {
    const { owner, member, boardId, columnId } = await createBoard();
    const tab = await openTab(member, boardId);
    tab.socket.emit("leave-board", boardId);
    const joining = join(tab.socket, boardId);
    tab.socket.emit("leave-board", boardId);
    await joining;
    await createCard(owner, columnId, "Unseen");
    await wait(QUIET_MS);
    expect(tab.names()).toEqual([]);
  });

  it("limits a socket to 5 boards", async () => {
    const owner = await signUp("many");
    const socket = open(owner.client.cookieHeader);
    await outcome(socket);
    const { data } = await owner.client.graphql(
      `mutation { ${[1, 2, 3, 4, 5].map((i) => `b${i}: createBoard(name: "B") { id }`).join(" ")} }`
    );
    const extra = await owner.client.graphql(`mutation { createBoard(name: "B") { id } }`);
    const boards = Object.values<{ id: string }>(data).map((board) => board.id);
    const results = await Promise.all(boards.map((id) => join(socket, id)));
    expect(results).toEqual(Array(5).fill("joined"));
    expect(await join(socket, extra.data.createBoard.id)).toBe("limit");
  });

  it("limits a user to 10 simultaneous connections", async () => {
    const user = await signUp("tabs");
    const results = await Promise.all(
      Array.from({ length: 12 }, () => outcome(open(user.client.cookieHeader)))
    );
    expect(results.filter((result) => result === "connected")).toHaveLength(10);
    expect(results.filter((result) => result === "Too many connections")).toHaveLength(2);

    // Closing a tab frees its place.
    sockets.find((socket) => socket.connected)!.close();
    await wait(100);
    expect(await outcome(open(user.client.cookieHeader))).toBe("connected");
  });

  it.each([false, true])("rejects foreign origins (polling: %s)", async (polling) => {
    const { client } = await signUp("origin");
    const connect = (origin: string) =>
      outcome(open(client.cookieHeader, { origin, polling }));
    expect(await connect("https://evil.example")).not.toBe("connected");
    expect(await connect("null")).not.toBe("connected");
    expect(await connect(PUBLIC_URL)).toBe("connected");
  });

  it("disconnects when the session expires", async () => {
    const user = await signUp("expiring");
    const token = await encode({
      token: { userId: user.id },
      secret: server.secret,
      maxAge: 2,
    });
    const cookie = `__Secure-next-auth.session-token=${token}`;
    const socket = open(cookie);
    expect(await outcome(socket)).toBe("connected");
    const reason = await new Promise((resolve) => socket.once("disconnect", resolve));
    expect(reason).toBe("io server disconnect");
    // next-auth tolerates 15 seconds of clock drift; reconnecting must still fail.
    expect(await outcome(open(cookie))).toBe("Authentication failed");
  });
});
