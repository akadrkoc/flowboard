import { decode } from "next-auth/jwt";
import { io } from "socket.io-client";
import { expect, it } from "vitest";
import { getFreePort, startAppServer } from "../support/appServer";
import { HttpClient } from "../support/httpClient";
import { startMongo } from "../support/localMongo";

const COOKIE = "__Secure-next-auth.session-token";

it("rejects requests during a database outage without ending the session", async () => {
  const mongo = await startMongo();
  let mongoRuns = true;
  // Fail fast instead of waiting 30 seconds for the database.
  const uri = new URL(mongo.uriFor("flowboard-outage"));
  uri.searchParams.set("serverSelectionTimeoutMS", "500");
  const server = await startAppServer({
    mongoUri: uri.toString(),
    port: await getFreePort(),
    publicUrl: "https://flowboard.test",
    trustedProxyHops: 1,
  });
  try {
    const client = new HttpClient(server.url, "192.0.2.1");
    await client.register("ada@outage.example", "a-decent-passphrase");
    await client.login("ada@outage.example", "a-decent-passphrase");
    expect((await client.graphql(`{ me { email } }`)).data.me).not.toBeNull();

    await mongo.stop();
    mongoRuns = false;

    const res = await client.postJson("/api/graphql", { query: `{ me { email } }` });
    expect(res.status).toBe(503);
    expect((await res.json()).errors[0].extensions.code).toBe("SERVICE_UNAVAILABLE");

    // This request writes the cookie again; the user must still be in it.
    expect((await client.request("/api/auth/session")).status).toBe(200);
    const token = client.cookieHeader.split("; ").find((c) => c.startsWith(`${COOKIE}=`))!;
    const session = await decode({ token: token.slice(COOKIE.length + 1), secret: server.secret });
    expect(session?.userId).toEqual(expect.any(String));

    const socket = io(server.url, {
      reconnection: false,
      transports: ["websocket"],
      extraHeaders: { Cookie: client.cookieHeader },
    });
    const error = await new Promise<Error>((resolve) => socket.once("connect_error", resolve));
    expect(error.message).toBe("Temporarily unavailable");
  } finally {
    await server.stop();
    if (mongoRuns) await mongo.stop();
  }
});
