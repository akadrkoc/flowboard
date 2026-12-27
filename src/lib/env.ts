const MIN_SECRET_LENGTH = 32;
const EXAMPLE_SECRET = "generate-a-random-secret-here"; // from .env.example

let validated = false;

/** Rules for a running production server. `next build` needs no real secrets. */
function validateProduction(): void {
  const secret = process.env.NEXTAUTH_SECRET!;
  if (secret === EXAMPLE_SECRET || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `NEXTAUTH_SECRET must be a random value of at least ${MIN_SECRET_LENGTH} characters (e.g. openssl rand -base64 32)`
    );
  }

  // Defaulting to 0 behind a proxy would put every user in one rate-limit bucket.
  if (!process.env.TRUSTED_PROXY_HOPS?.trim()) {
    throw new Error(
      "TRUSTED_PROXY_HOPS must be set in production: the number of reverse proxies in front of the app (0 if clients connect directly). See README."
    );
  }
}

export function validateEnv(): void {
  if (validated) return;

  const required = ["MONGODB_URI", "NEXTAUTH_URL", "NEXTAUTH_SECRET"];
  const missing = required.filter((key) => !process.env[key]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(", ")}`
    );
  }

  if (process.env.PORT) {
    const port = parseInt(process.env.PORT, 10);
    if (Number.isNaN(port) || port < 1 || port > 65535) {
      throw new Error("PORT must be a valid port number (1–65535)");
    }
  }

  if (process.env.GRAPHQL_RATE_LIMIT) {
    const limit = parseInt(process.env.GRAPHQL_RATE_LIMIT, 10);
    if (Number.isNaN(limit) || limit < 1) {
      throw new Error("GRAPHQL_RATE_LIMIT must be a positive integer");
    }
  }

  if (process.env.GRAPHQL_MAX_DEPTH) {
    const depth = parseInt(process.env.GRAPHQL_MAX_DEPTH, 10);
    if (Number.isNaN(depth) || depth < 1) {
      throw new Error("GRAPHQL_MAX_DEPTH must be a positive integer");
    }
  }

  if (process.env.SESSION_MAX_AGE_SECONDS) {
    const maxAge = parseInt(process.env.SESSION_MAX_AGE_SECONDS, 10);
    if (Number.isNaN(maxAge) || maxAge < 60) {
      throw new Error("SESSION_MAX_AGE_SECONDS must be an integer >= 60");
    }
  }

  const hops = process.env.TRUSTED_PROXY_HOPS?.trim();
  if (hops && !/^\d+$/.test(hops)) {
    throw new Error("TRUSTED_PROXY_HOPS must be a non-negative integer");
  }

  const isBuilding = process.env.NEXT_PHASE === "phase-production-build";
  if (process.env.NODE_ENV === "production" && !isBuilding) {
    validateProduction();
  }

  // Only remember success, so that a failed check fails again on the next call.
  validated = true;
}
