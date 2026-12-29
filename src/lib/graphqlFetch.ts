import { goToLogin } from "@/lib/goToLogin";
import { getConnectedSocketId } from "@/lib/socket";
import { SOCKET_ID_HEADER } from "@/types/realtime";

/** An error the API answered with, as opposed to a failed connection. */
export class GraphQLRequestError extends Error {
  constructor(
    message: string,
    /** Such as "FORBIDDEN" or "NOT_FOUND". */
    readonly code?: string
  ) {
    super(message);
  }
}

let pendingMutations = 0;

/** True while a change is on its way to the server. */
export function hasPendingMutations(): boolean {
  return pendingMutations > 0;
}

export async function graphqlFetch<T = unknown>(
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  const isMutation = query.trimStart().startsWith("mutation");
  const socketId = getConnectedSocketId();

  if (isMutation) pendingMutations++;
  try {
    const res = await fetch("/api/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(socketId && { [SOCKET_ID_HEADER]: socketId }),
      },
      body: JSON.stringify({ query, variables }),
    });

    const json = await res.json();

    if (json.errors) {
      const [{ message, extensions }] = json.errors;
      // The session has ended, for example from another device.
      if (extensions?.code === "UNAUTHENTICATED" && typeof window !== "undefined") {
        goToLogin();
      }
      throw new GraphQLRequestError(message, extensions?.code);
    }

    return json.data;
  } finally {
    if (isMutation) pendingMutations--;
  }
}
