import mongoose from "mongoose";
import { io, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from "vitest";
import { getFreePort, startAppServer } from "../support/appServer";
import { HttpClient } from "../support/httpClient";

const PASSWORD = "a-decent-passphrase";
const NEW_PASSWORD = "another-passphrase";

describe("sessions on the compiled server", () => {
  // Other files log in too, which would show up in the audit log.
  const mongoUri = inject("mongoUri").replace("flowboard-test", "flowboard-sessions");
  let server: Awaited<ReturnType<typeof startAppServer>>;
  let db: mongoose.Connection;
  let nextIp = 1;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    db = await mongoose.createConnection(mongoUri).asPromise();
    server = await startAppServer({
      mongoUri,
      port: await getFreePort(),
      publicUrl: "https://flowboard.test",
      trustedProxyHops: 1,
    });
  });
  afterEach(() => sockets.splice(0).forEach((socket) => socket.close()));
  afterAll(async () => {
    await server?.stop();
    await db?.close();
  });

  const newClient = () => new HttpClient(server.url, `192.0.2.${nextIp++}`);
  const me = async (client: HttpClient) =>
    (await client.graphql(`{ me { email } }`)).data?.me?.email ?? null;

  function connect(client: HttpClient): Socket {
    const socket = io(server.url, {
      forceNew: true,
      reconnection: false,
      transports: ["websocket"],
      extraHeaders: { Cookie: client.cookieHeader, "X-Forwarded-For": `198.51.100.${nextIp++}` },
    });
    sockets.push(socket);
    return socket;
  }
  const outcome = (socket: Socket) =>
    new Promise<string>((resolve) => {
      socket.once("connect", () => resolve("connected"));
      socket.once("connect_error", (err) => resolve(err.message));
    });

  /** One account that is signed in on two devices, each with an open socket. */
  async function twoDevices(name: string) {
    const email = `${name}@sessions.example`;
    const [first, second] = [newClient(), newClient()];
    await first.register(email, PASSWORD);
    for (const client of [first, second]) await client.login(email, PASSWORD);
    const open = [connect(first), connect(second)];
    for (const socket of open) expect(await outcome(socket)).toBe("connected");
    const closed = open.map(
      (socket) => new Promise<string>((resolve) => socket.once("disconnect", resolve))
    );
    return { email, first, second, closed };
  }

  it("ends all other sessions and sockets after a password change", async () => {
    const { email, first, second, closed } = await twoDevices("change");
    const { data } = await first.graphql(
      `mutation { changePassword(currentPassword: "${PASSWORD}", newPassword: "${NEW_PASSWORD}") }`
    );
    expect(data.changePassword).toBe(true);
    expect(await Promise.all(closed)).toEqual(Array(2).fill("io server disconnect"));

    expect(await me(second)).toBeNull();
    expect(await outcome(connect(second))).toBe("Authentication failed");
    // The session endpoint must not repair the old cookie either.
    await second.request("/api/auth/session");
    expect(await me(second)).toBeNull();
    expect((await second.request("/")).status).toBe(307);

    expect((await second.login(email, PASSWORD)).status).toBe(401);
    expect((await first.login(email, NEW_PASSWORD)).status).toBe(200);
    expect(await me(first)).toBe(email);
    expect(await outcome(connect(first))).toBe("connected");
  });

  it("signs out every device", async () => {
    const { first, second, closed } = await twoDevices("everywhere");
    await first.graphql(`mutation { signOutEverywhere }`);
    await Promise.all(closed);
    expect(await me(first)).toBeNull();
    expect(await me(second)).toBeNull();
  });

  it("closes the sockets of a deleted account", async () => {
    const { first, second, closed } = await twoDevices("deleted");
    const { data } = await first.graphql(`mutation { deleteAccount(password: "${PASSWORD}") }`);
    expect(data.deleteAccount).toBe(true);
    await Promise.all(closed);
    expect(await me(second)).toBeNull();
    expect(await outcome(connect(second))).toBe("Authentication failed");
  });

  it("records registration and logins without the typed email or password", async () => {
    const client = newClient();
    await client.register("audit@sessions.example", PASSWORD);
    const user = await db.collection("users").findOne({ email: "audit@sessions.example" });
    await client.login("audit@sessions.example", "wrong-passphrase");
    await client.login("audit@sessions.example", PASSWORD);
    await client.login("typed-secret@sessions.example", "wrong-passphrase");

    const own = await db.collection("auditlogs").find({ actorId: user!._id }).sort({ _id: 1 }).toArray();
    expect(own.map((entry) => entry.action)).toEqual([
      "auth.registered",
      "auth.login_failed",
      "auth.login",
    ]);
    const all = JSON.stringify(await db.collection("auditlogs").find().toArray());
    expect(all).not.toMatch(/passphrase|typed-secret/);
    expect(await db.collection("auditlogs").countDocuments({ action: "auth.login_failed", actorId: null })).toBe(1);
  });
});
