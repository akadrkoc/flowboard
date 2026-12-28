import mongoose, { type ClientSession } from "mongoose";

/**
 * Runs `work` in a MongoDB transaction: either all of its writes are kept or
 * none. When two transactions change the same document, MongoDB lets one of them
 * start over, so `work` may run several times. It must therefore
 * - read everything it needs itself, passing `session` to every query, and
 * - not send live events or write logs; do that after this function returns.
 */
export function inTransaction<T>(
  work: (session: ClientSession) => Promise<T>
): Promise<T> {
  return mongoose.connection.transaction(work) as Promise<T>;
}
