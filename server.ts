import "./src/lib/productionDefault"; // must stay first
import { loadEnvConfig } from "@next/env";
import { createServer } from "http";
import { parse } from "url";
import next from "next";
import { validateEnv } from "./src/lib/env";
import { connectDB } from "./src/lib/mongodb";
import { setRealtimeServer } from "./src/lib/realtime";
import { createSocketServer } from "./src/lib/socketServer";
import { setClientIpHeader } from "./src/lib/clientIp";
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

  setRealtimeServer(createSocketServer(httpServer));

  httpServer.listen(PORT, () => {
    console.log(`> Server ready on http://localhost:${PORT}`);
  });
}).catch((err) => {
  failStartup("Next.js failed to start", err);
});
