import { GraphQLError, type GraphQLResolveInfo } from "graphql";
import type { GraphQLContext } from "@/app/api/graphql/route";

const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

// Each resolver declares its own argument types, so the map must accept any.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Resolver = (parent: unknown, args: any, ctx: GraphQLContext) => unknown;

/**
 * Wraps root resolvers so every argument declared as `ID` in the schema is
 * checked before the resolver runs. Reading the types from the schema means new
 * fields are covered automatically.
 */
export function withIdValidation(resolvers: Record<string, Resolver>) {
  return Object.fromEntries(
    Object.entries(resolvers).map(([name, resolve]) => [
      name,
      (
        parent: unknown,
        args: Record<string, unknown>,
        ctx: GraphQLContext,
        info: GraphQLResolveInfo
      ) => {
        assertValidIds(args, info);
        return resolve(parent, args, ctx);
      },
    ])
  );
}

function assertValidIds(
  args: Record<string, unknown>,
  info: GraphQLResolveInfo
): void {
  const field = info.parentType.getFields()[info.fieldName];
  for (const arg of field.args) {
    // "ID!", "[ID!]!" and "ID" all reduce to "ID".
    if (String(arg.type).replace(/[[\]!]/g, "") !== "ID") continue;

    const value = args[arg.name];
    if (value === undefined || value === null) continue;

    const ids = Array.isArray(value) ? value : [value];
    if (!ids.every((id) => OBJECT_ID_RE.test(String(id)))) {
      throw new GraphQLError(`Invalid ${arg.name}`, {
        extensions: { code: "BAD_USER_INPUT" },
      });
    }
  }
}
