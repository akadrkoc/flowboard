import type { ApolloServerOptions } from "@apollo/server";
import type { GraphQLFormattedError } from "graphql";
import type { GraphQLContext } from "@/app/api/graphql/route";
import { resolvers } from "@/graphql/resolvers";
import { typeDefs } from "@/graphql/typeDefs";
import { getGraphQLValidationRules } from "@/graphql/validationRules";

/** Errors with these codes are written for the client; all others are internal. */
const PUBLIC_ERROR_CODES = new Set<unknown>([
  // Thrown by our own code
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "BAD_USER_INPUT",
  "RATE_LIMITED",
  // Produced by Apollo for malformed requests
  "BAD_REQUEST",
  "GRAPHQL_PARSE_FAILED",
  "GRAPHQL_VALIDATION_FAILED",
  "OPERATION_RESOLUTION_FAILURE",
  "PERSISTED_QUERY_NOT_FOUND",
  "PERSISTED_QUERY_NOT_SUPPORTED",
]);

/**
 * GraphQL validation time grows with the square of the query size, and it runs
 * before any login check. The app's own queries stay well below this limit.
 */
export const MAX_QUERY_TOKENS = 1000;

function formatError(
  formattedError: GraphQLFormattedError,
  error: unknown
): GraphQLFormattedError {
  if (PUBLIC_ERROR_CODES.has(formattedError.extensions?.code)) {
    return formattedError;
  }

  // Apollo passes a GraphQLError wrapper; log what was actually thrown.
  const original = (error as { originalError?: unknown }).originalError ?? error;
  console.error("[graphql] unexpected error:", original);

  if (process.env.NODE_ENV !== "production") return formattedError;
  return {
    message: "Internal server error",
    path: formattedError.path,
    extensions: { code: "INTERNAL_SERVER_ERROR" },
  };
}

/** Kept apart from the route so tests run the same configuration. */
export function createApolloOptions(): ApolloServerOptions<GraphQLContext> {
  return {
    typeDefs,
    resolvers,
    includeStacktraceInErrorResponses: process.env.NODE_ENV !== "production",
    hideSchemaDetailsFromClientErrors: true,
    parseOptions: { maxTokens: MAX_QUERY_TOKENS },
    validationRules: getGraphQLValidationRules(),
    formatError,
  };
}
