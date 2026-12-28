import { spawn } from "child_process";
import { randomBytes } from "crypto";
import { existsSync } from "fs";
import { createServer, type AddressInfo } from "net";
import { assertLocalMongoUri } from "./localMongo";

const START_TIMEOUT_MS = 30_000;

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

interface AppServerOptions {
  mongoUri: string;
  port: number;
  /** Use https to get the __Secure- cookies that production has. */
  publicUrl: string;
  trustedProxyHops: number;
}

/** Runs the compiled server exactly like `npm start` does. Needs `npm run build`. */
export async function startAppServer(options: AppServerOptions) {
  if (!existsSync("dist/server.js") || !existsSync(".next/BUILD_ID")) {
    throw new Error("No production build found. Run `npm run build` first.");
  }
  assertLocalMongoUri(options.mongoUri);
  const secret = randomBytes(32).toString("hex");

  const child = spawn(process.execPath, ["dist/server.js"], {
    // Values set here win over .env.local, which server.ts also loads.
    env: {
      ...process.env,
      NODE_ENV: "production",
      MONGODB_URI: options.mongoUri,
      NEXTAUTH_URL: options.publicUrl,
      NEXTAUTH_SECRET: secret,
      TRUSTED_PROXY_HOPS: String(options.trustedProxyHops),
      GRAPHQL_RATE_LIMIT: "120",
      GRAPHQL_MAX_DEPTH: "10",
      PORT: String(options.port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  await new Promise<void>((resolve, reject) => {
    const fail = (reason: string) => reject(new Error(`${reason}\n${output}`));
    const timer = setTimeout(() => {
      child.kill();
      fail("The server did not start in time.");
    }, START_TIMEOUT_MS);

    const onData = (chunk: Buffer) => {
      output += chunk;
      if (!output.includes("Server ready")) return;
      clearTimeout(timer);
      resolve();
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("exit", (code) => {
      clearTimeout(timer);
      fail(`The server exited with code ${code}.`);
    });
  });

  return {
    url: `http://localhost:${options.port}`,
    /** Lets tests sign their own session tokens. */
    secret,
    stop: () =>
      new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        child.kill();
      }),
  };
}
