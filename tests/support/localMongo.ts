import { MongoMemoryReplSet } from "mongodb-memory-server-core";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Tests delete data. Every config calls this before anything runs, so a shell
 * that points at a real database stops the run instead of risking it.
 */
export function assertLocalMongoUri(uri: string | undefined): void {
  if (!uri) return;

  // mongodb://user:password@host1:1,host2:2/db?options -> "host1:1,host2:2"
  const authority = uri.match(/^mongodb:\/\/([^/?]+)/)?.[1] ?? "";
  const hosts = authority.slice(authority.lastIndexOf("@") + 1).split(",");
  const isLocal = hosts.every((host) =>
    LOCAL_HOSTS.has(host.replace(/:\d+$/, "").toLowerCase())
  );

  // The URI may contain a password, so it is not part of the message.
  if (!isLocal) {
    throw new Error(
      "Refusing to run tests: MONGODB_URI does not point to a local database. Unset it; tests start their own MongoDB."
    );
  }
}

/** A throwaway single-node replica set, which MongoDB transactions require. */
export async function startMongo() {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  return {
    uriFor: (dbName: string) => {
      const uri = replSet.getUri(dbName);
      assertLocalMongoUri(uri);
      return uri;
    },
    stop: () => replSet.stop(),
  };
}
