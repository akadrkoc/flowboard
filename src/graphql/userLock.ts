import { GraphQLError } from "graphql";
import type { ClientSession } from "mongoose";
import { User } from "@/models/User";

/**
 * Makes a transaction that gives a user a board take turns with the deletion of
 * that account, so no board ends up with an owner or member who is gone.
 */
export async function lockUser(userId: string, session: ClientSession): Promise<void> {
  const { matchedCount } = await User.updateOne(
    { _id: userId },
    { $currentDate: { updatedAt: true } },
    { session }
  );
  if (matchedCount === 0) {
    throw new GraphQLError("This account no longer exists", {
      extensions: { code: "NOT_FOUND" },
    });
  }
}
