import { startAppServer } from "../support/appServer";
import { startMongo } from "../support/localMongo";

export const E2E_PORT = 3210;

/** Starts MongoDB and the compiled app; the returned function stops both. */
export default async function globalSetup() {
  const mongo = await startMongo();
  try {
    const server = await startAppServer({
      mongoUri: mongo.uriFor("flowboard-e2e"),
      port: E2E_PORT,
      publicUrl: `http://localhost:${E2E_PORT}`,
      trustedProxyHops: 1,
    });
    return async () => {
      await server.stop();
      await mongo.stop();
    };
  } catch (err) {
    await mongo.stop();
    throw err;
  }
}
