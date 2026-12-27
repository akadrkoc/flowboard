import { ApolloServer } from "@apollo/server";
import { parse } from "graphql";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const boardModel = vi.hoisted(() => ({
  create: vi.fn(),
  find: vi.fn(),
  findById: vi.fn(),
}));
vi.mock("@/lib/mongodb", () => ({ connectDB: vi.fn() }));
vi.mock("@/models/Board", () => ({ Board: boardModel }));

import * as clientQueries from "@/store/queries";
import { createApolloOptions, MAX_QUERY_TOKENS } from "./apolloOptions";

const USER_ID = "a".repeat(24);

async function execute(query: string, variables?: Record<string, unknown>) {
  const server = new ApolloServer(createApolloOptions());
  const { body } = await server.executeOperation(
    { query, variables },
    { contextValue: { userId: USER_ID } }
  );
  if (body.kind !== "single") throw new Error("Expected a single result");
  return body.singleResult;
}

const aliases = (count: number, field: string) =>
  Array.from({ length: count }, (_, i) => `a${i}: ${field}`).join("\n");

describe("GraphQL server options", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.values(boardModel).forEach((fn) => fn.mockReset());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  // Small batches are stopped by the root field rule, big ones already by the
  // token limit. Neither may reach a resolver.
  it.each([
    [6, "GRAPHQL_VALIDATION_FAILED", /at most 5/],
    [50, "GRAPHQL_VALIDATION_FAILED", /at most 5/],
    [300, "GRAPHQL_PARSE_FAILED", /1000 tokens/],
  ])("rejects %i aliased mutations before any resolver runs", async (count, code, message) => {
    const fields = aliases(count, `createBoard(name: "x") { id }`);
    const queries = [
      `mutation { ${fields} }`,
      `mutation { ...F } fragment F on Mutation { ${fields} }`,
      `mutation { ... on Mutation { ${fields} } }`,
    ];
    for (const query of queries) {
      const result = await execute(query);
      expect(result.errors?.[0].message).toMatch(message);
      expect(result.errors?.[0].extensions?.code).toBe(code);
    }
    expect(boardModel.create).not.toHaveBeenCalled();
  });

  it("returns BAD_USER_INPUT for malformed IDs without touching the database", async () => {
    const operations = [
      `{ board(id: "abc") { id } }`,
      `{ comments(cardId: "abc") { id } }`,
      `mutation { deleteColumn(columnId: "abc") }`,
      `mutation { removeMember(boardId: "${USER_ID}", userId: "abc") { id } }`,
      `mutation { completeSprint(sprintId: "abc") { id } }`,
    ];
    for (const query of operations) {
      const result = await execute(query);
      expect(result.errors?.[0].extensions?.code).toBe("BAD_USER_INPUT");
      expect(JSON.stringify(result)).not.toContain("Cast to ObjectId");
    }
    expect(boardModel.findById).not.toHaveBeenCalled();
  });

  it("requires a title in createCard", async () => {
    const result = await execute(
      `mutation { createCard(columnId: "${USER_ID}", input: {}) { id } }`
    );
    expect(result.errors?.[0].message).toMatch(/title/i);
    expect(result.errors?.[0].extensions?.code).toBe("BAD_USER_INPUT");
  });

  it("hides and logs unexpected errors in production", async () => {
    const internal = new mongoose.Error.CastError("ObjectId", "abc", "_id");
    boardModel.find.mockImplementation(() => {
      throw internal;
    });
    const result = await execute(`{ boards { id } }`);
    expect(result.errors?.[0].message).toBe("Internal server error");
    expect(JSON.stringify(result)).not.toContain("Cast to");
    expect(console.error).toHaveBeenCalledWith(expect.any(String), internal);
  });

  it("keeps intentional errors visible", async () => {
    boardModel.findById.mockReturnValue({ lean: async () => null });
    const result = await execute(`{ board(id: "${USER_ID}") { id } }`);
    expect(result.errors?.[0]).toMatchObject({
      message: "Board not found",
      extensions: { code: "NOT_FOUND" },
    });
  });

  it("does not suggest schema names", async () => {
    const result = await execute(`{ board(id: "${USER_ID}") { nam } }`);
    expect(result.errors?.[0].message).toContain("nam");
    expect(JSON.stringify(result)).not.toContain("Did you mean");
  });

  it("rejects huge queries before the quadratic validation step", async () => {
    const startedAt = performance.now();
    const result = await execute(`{ me { ${"id ".repeat(8000)} } }`);
    expect(performance.now() - startedAt).toBeLessThan(200);
    expect(result.errors?.[0].extensions?.code).toBe("GRAPHQL_PARSE_FAILED");
  });

  it("leaves ample room for every query the app sends", () => {
    for (const query of Object.values(clientQueries)) {
      expect(() => parse(query, { maxTokens: MAX_QUERY_TOKENS / 5 })).not.toThrow();
    }
  });
});
