import { ApolloServer } from "@apollo/server";
import { buildSchema } from "graphql";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/app/api/graphql/route";
import { createApolloOptions } from "@/graphql/apolloOptions";
import { typeDefs } from "@/graphql/typeDefs";
import { connectDB } from "@/lib/mongodb";
import { Board } from "@/models/Board";
import { Card } from "@/models/Card";
import { Column } from "@/models/Column";
import { Comment } from "@/models/Comment";
import { hashPassword } from "@/lib/password";
import { Invitation } from "@/models/Invitation";
import { Sprint } from "@/models/Sprint";
import { Subtask } from "@/models/Subtask";
import { User } from "@/models/User";

const ROLES = ["owner", "member", "stranger", "anonymous"] as const;
type Role = (typeof ROLES)[number];
type Outcome = "OK" | "FORBIDDEN" | "UNAUTHENTICATED" | "NOT_FOUND" | "BAD_USER_INPUT";

type Fixture = Awaited<ReturnType<typeof createFixture>>;

interface MatrixEntry {
  /** The field with its arguments and selection. */
  call: (f: Fixture) => string;
  expected: Record<Role, Outcome>;
}

const LOGGED_IN: MatrixEntry["expected"] = {
  owner: "OK",
  member: "OK",
  stranger: "OK",
  anonymous: "UNAUTHENTICATED",
};
const BOARD_MEMBERS: MatrixEntry["expected"] = { ...LOGGED_IN, stranger: "FORBIDDEN" };
const OWNER_ONLY: MatrixEntry["expected"] = { ...BOARD_MEMBERS, member: "FORBIDDEN" };
const INVITED_ONLY: MatrixEntry["expected"] = {
  owner: "NOT_FOUND",
  member: "NOT_FOUND",
  stranger: "OK",
  anonymous: "UNAUTHENTICATED",
};

/**
 * Who may call what. Every root field of the schema must be listed here; the
 * first test fails when a new one is missing.
 */
const MATRIX: Record<string, MatrixEntry> = {
  // Only returns the caller's own boards; checked separately below.
  "Query.boards": { call: () => `boards { id }`, expected: LOGGED_IN },
  // Returns null without a session instead of an error.
  "Query.me": { call: () => `me { id }`, expected: { ...LOGGED_IN, anonymous: "OK" } },
  "Query.board": {
    call: (f) => `board(id: "${f.board}") { id columns { id cards { id } } }`,
    expected: BOARD_MEMBERS,
  },
  "Query.comments": {
    call: (f) => `comments(cardId: "${f.card}") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Query.subtasks": {
    call: (f) => `subtasks(cardId: "${f.card}") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Query.activityFeed": {
    call: (f) => `activityFeed(cardId: "${f.card}") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Query.boardMembers": {
    call: (f) => `boardMembers(boardId: "${f.board}") { id email }`,
    expected: BOARD_MEMBERS,
  },
  "Query.boardInvitations": {
    call: (f) => `boardInvitations(boardId: "${f.board}") { id email boardName }`,
    expected: OWNER_ONLY,
  },
  "Query.myInvitations": { call: () => `myInvitations { id }`, expected: LOGGED_IN },
  "Query.sprints": {
    call: (f) => `sprints(boardId: "${f.board}") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Query.activeSprint": {
    call: (f) => `activeSprint(boardId: "${f.board}") { id }`,
    expected: BOARD_MEMBERS,
  },

  "Mutation.createBoard": {
    call: () => `createBoard(name: "New") { id }`,
    expected: LOGGED_IN,
  },
  "Mutation.createCard": {
    call: (f) => `createCard(columnId: "${f.firstColumn}", input: { title: "New" }) { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.moveCard": {
    call: (f) =>
      `moveCard(cardId: "${f.card}", toColumnId: "${f.lastColumn}", newIndex: 0) { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.updateCard": {
    call: (f) => `updateCard(cardId: "${f.card}", input: { title: "Changed" }) { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.deleteCard": {
    call: (f) => `deleteCard(cardId: "${f.card}")`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.restoreCard": {
    call: (f) => `restoreCard(cardId: "${f.deletedCard}") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.moveCards": {
    call: (f) => `moveCards(cardIds: ["${f.card}"], toColumnId: "${f.lastColumn}") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.deleteCards": {
    call: (f) => `deleteCards(cardIds: ["${f.card}"])`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.restoreCards": {
    call: (f) => `restoreCards(cardIds: ["${f.deletedCard}"]) { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.addComment": {
    call: (f) => `addComment(cardId: "${f.card}", text: "Hi") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.addSubtask": {
    call: (f) => `addSubtask(cardId: "${f.card}", title: "New") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.toggleSubtask": {
    call: (f) => `toggleSubtask(subtaskId: "${f.subtask}") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.updateSubtask": {
    call: (f) => `updateSubtask(subtaskId: "${f.subtask}", title: "Changed") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.deleteSubtask": {
    call: (f) => `deleteSubtask(subtaskId: "${f.subtask}")`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.addColumn": {
    call: (f) => `addColumn(boardId: "${f.board}", name: "New") { id }`,
    expected: OWNER_ONLY,
  },
  "Mutation.renameColumn": {
    call: (f) => `renameColumn(columnId: "${f.firstColumn}", name: "Changed") { id }`,
    expected: OWNER_ONLY,
  },
  "Mutation.deleteColumn": {
    call: (f) => `deleteColumn(columnId: "${f.lastColumn}")`,
    expected: OWNER_ONLY,
  },
  "Mutation.inviteMember": {
    call: (f) => `inviteMember(boardId: "${f.board}", email: "new@example.com") { id }`,
    expected: OWNER_ONLY,
  },
  "Mutation.cancelInvitation": {
    call: (f) => `cancelInvitation(invitationId: "${f.invitation}")`,
    expected: OWNER_ONLY,
  },
  // The invitation is for the stranger. Others learn nothing about it.
  "Mutation.acceptInvitation": {
    call: (f) => `acceptInvitation(invitationId: "${f.invitation}") { id }`,
    expected: INVITED_ONLY,
  },
  "Mutation.declineInvitation": {
    call: (f) => `declineInvitation(invitationId: "${f.invitation}")`,
    expected: INVITED_ONLY,
  },
  "Mutation.renameBoard": {
    call: (f) => `renameBoard(boardId: "${f.board}", name: "Changed") { id }`,
    expected: OWNER_ONLY,
  },
  "Mutation.transferBoard": {
    call: (f) => `transferBoard(boardId: "${f.board}", userId: "${f.users.member}") { id }`,
    expected: OWNER_ONLY,
  },
  "Mutation.deleteBoard": {
    call: (f) => `deleteBoard(boardId: "${f.board}")`,
    expected: OWNER_ONLY,
  },
  // These only affect the caller. accounts.test.ts checks what they do.
  "Mutation.signOutEverywhere": { call: () => `signOutEverywhere`, expected: LOGGED_IN },
  "Mutation.changePassword": {
    call: () => `changePassword(currentPassword: "a-decent-passphrase", newPassword: "another-passphrase")`,
    expected: LOGGED_IN,
  },
  // Both the owner and the stranger own a board, which has to go first.
  "Mutation.deleteAccount": {
    call: () => `deleteAccount(password: "a-decent-passphrase")`,
    expected: { ...LOGGED_IN, owner: "BAD_USER_INPUT", stranger: "BAD_USER_INPUT" },
  },
  // The target is the member, so for that role this is "leave the board".
  "Mutation.removeMember": {
    call: (f) => `removeMember(boardId: "${f.board}", userId: "${f.users.member}") { id }`,
    expected: BOARD_MEMBERS,
  },
  "Mutation.createSprint": {
    call: (f) =>
      `createSprint(boardId: "${f.board}", name: "New", startDate: "2026-01-01", endDate: "2026-01-14") { id }`,
    expected: OWNER_ONLY,
  },
  "Mutation.completeSprint": {
    call: (f) => `completeSprint(sprintId: "${f.sprint}") { id }`,
    expected: OWNER_ONLY,
  },
};

// bcrypt is slow on purpose; one hash for all users is enough here.
const passwordHash = await hashPassword("a-decent-passphrase");

async function createFixture() {
  const createUser = async (name: string) =>
    (
      await User.create({ name, email: `${name}@example.com`, provider: "credentials", passwordHash })
    ).id as string;
  const users = {
    owner: await createUser("owner"),
    member: await createUser("member"),
    stranger: await createUser("stranger"),
    anonymous: null,
  };

  const createBoard = async (ownerId: string, memberIds: string[]) => {
    const board = await Board.create({ name: "Board", ownerId, memberIds });
    const todo = await Column.create({ name: "To Do", boardId: board._id, order: 0 });
    const done = await Column.create({ name: "Done", boardId: board._id, order: 1 });
    board.columnIds = [todo._id, done._id];
    await board.save();
    return { board: board.id as string, columns: [todo.id as string, done.id as string] };
  };
  const { board, columns } = await createBoard(users.owner, [users.owner, users.member]);
  // The stranger is a normal user with a board of their own.
  const other = await createBoard(users.stranger, [users.stranger]);

  const inFirstColumn = { boardId: board, columnId: columns[0] };
  const card = await Card.create({ ...inFirstColumn, title: "Card", order: 0 });
  const deletedCard = await Card.create({
    ...inFirstColumn,
    title: "Deleted",
    order: 1,
    deletedAt: new Date(),
  });
  await Comment.create({ cardId: card._id, text: "Hello", authorName: "owner" });
  const subtask = await Subtask.create({ cardId: card._id, title: "Subtask" });
  const sprint = await Sprint.create({
    boardId: board,
    name: "Sprint",
    startDate: new Date("2026-01-01"),
    endDate: new Date("2026-01-14"),
    isActive: true,
  });

  const invitation = await Invitation.create({
    boardId: board,
    email: "stranger@example.com",
    invitedBy: users.owner,
    expiresAt: new Date(Date.now() + 60_000),
  });

  return {
    users,
    invitation: invitation.id as string,
    board,
    firstColumn: columns[0],
    lastColumn: columns[1],
    otherBoard: other.board,
    otherColumn: other.columns[0],
    card: card.id as string,
    deletedCard: deletedCard.id as string,
    subtask: subtask.id as string,
    sprint: sprint.id as string,
  };
}

/** Everything in the database, to prove that a rejected call changed nothing. */
async function dumpDatabase(): Promise<string> {
  const collections = await mongoose.connection.db!.collections();
  collections.sort((a, b) => a.collectionName.localeCompare(b.collectionName));
  const contents = await Promise.all(
    collections.map(async (c) => [c.collectionName, await c.find().sort({ _id: 1 }).toArray()])
  );
  return JSON.stringify(contents.filter(([, documents]) => documents.length > 0));
}

const server = new ApolloServer<GraphQLContext>(createApolloOptions());

async function run(operation: "query" | "mutation", call: string, userId: string | null) {
  const { body } = await server.executeOperation(
    { query: `${operation} { result: ${call} }` },
    { contextValue: { userId } }
  );
  if (body.kind !== "single") throw new Error("Expected a single result");
  const { data, errors } = body.singleResult;
  return {
    data: data?.result,
    outcome: errors ? errors[0].extensions?.code : "OK",
  };
}

describe("GraphQL authorization", () => {
  let fixture: Fixture;

  beforeAll(async () => {
    await connectDB();
  });
  beforeEach(async () => {
    const collections = await mongoose.connection.db!.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
    fixture = await createFixture();
  });
  afterAll(async () => {
    await server.stop();
    await mongoose.disconnect();
  });

  it("covers every query and mutation in the schema", () => {
    const schema = buildSchema(typeDefs);
    const fields = [schema.getQueryType()!, schema.getMutationType()!].flatMap((type) =>
      Object.keys(type.getFields()).map((field) => `${type.name}.${field}`)
    );
    expect(Object.keys(MATRIX).sort()).toEqual(fields.sort());
  });

  const cases = Object.entries(MATRIX).flatMap(([field, { call, expected }]) =>
    ROLES.map((role) => ({ field, role, call, expected: expected[role] }))
  );

  it.each(cases)("$field as $role: $expected", async ({ field, role, call, expected }) => {
    const operation = field.startsWith("Query.") ? "query" : "mutation";
    const before = await dumpDatabase();

    const result = await run(operation, call(fixture), fixture.users[role]);

    expect(result.outcome).toBe(expected);
    if (expected !== "OK") {
      expect(result.data ?? null).toBeNull();
      expect(await dumpDatabase()).toBe(before);
    }
  });

  it("lists only boards the user belongs to", async () => {
    const boardsOf = async (role: Role) =>
      (await run("query", `boards { id }`, fixture.users[role])).data;
    expect(await boardsOf("owner")).toEqual([{ id: fixture.board }]);
    expect(await boardsOf("member")).toEqual([{ id: fixture.board }]);
    expect(await boardsOf("stranger")).toEqual([{ id: fixture.otherBoard }]);
  });

  it("does not let a member remove the owner or another member", async () => {
    const { users, board } = fixture;
    await Board.updateOne({ _id: board }, { $push: { memberIds: users.stranger } });
    for (const target of [users.owner, users.stranger]) {
      const call = `removeMember(boardId: "${board}", userId: "${target}") { id }`;
      expect((await run("mutation", call, users.member)).outcome).toBe("FORBIDDEN");
    }
  });

  it("does not move a card to another board, even for a member of both", async () => {
    const { users, otherBoard, otherColumn, card } = fixture;
    await Board.updateOne({ _id: otherBoard }, { $push: { memberIds: users.member } });
    const call = `moveCard(cardId: "${card}", toColumnId: "${otherColumn}", newIndex: 0) { id }`;
    expect((await run("mutation", call, users.member)).outcome).toBe("FORBIDDEN");
  });

  it("does not assign a card to someone outside the board", async () => {
    const { users, card } = fixture;
    const call = `updateCard(cardId: "${card}", input: { assigneeId: "${users.stranger}" }) { id }`;
    expect((await run("mutation", call, users.owner)).outcome).toBe("BAD_USER_INPUT");
  });
});
