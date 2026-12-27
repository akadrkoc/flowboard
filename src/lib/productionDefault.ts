// Must stay the first import in server.ts: Next.js and React read NODE_ENV while
// loading. The compiled server (dist/*.js) is only used by `npm start`, so treat
// it as production unless told otherwise. ts-node runs the .ts file instead.
if (!process.env.NODE_ENV && __filename.endsWith(".js")) {
  Object.assign(process.env, { NODE_ENV: "production" });
}

export {};
