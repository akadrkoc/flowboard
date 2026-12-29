import { ApolloServer } from "@apollo/server";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/app/api/graphql/route";
import { createApolloOptions } from "@/graphql/apolloOptions";
import { connectDB } from "@/lib/mongodb";
import { hashPassword, verifyPassword } from "@/lib/password";
import { Activity } from "@/models/Activity";
import { AuditLog } from "@/models/AuditLog";
import { Board } from "@/models/Board";
import { Card } from "@/models/Card";
import { Column } from "@/models/Column";
import { Comment } from "@/models/Comment";
import { Invitation } from "@/models/Invitation";
import { Sprint } from "@/models/Sprint";
import { Subtask } from "@/models/Subtask";
import { User } from "@/models/User";

const PASSWORD = "a-decent-passphrase";
const NEW_PASSWORD = "another-passphrase";

const server = new ApolloServer<GraphQLContext>(createApolloOptions());

/** Runs one field and returns its result, or the error code. */
async function run(userId: string, field: string, operation = "mutation") {
  const { body } = await server.executeOperation(
    { query: `${operation} { result: ${field} }` },
    { contextValue: { userId } }
  );
  if (body.kind !== "single") throw new Error("Expected a single result");
  const { data, errors } = body.singleResult;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (errors ? errors[0].extensions?.code : data?.result) as any;
}
const query = (userId: string, field: string) => run(userId, field, "query");

let passwordHash: string;
let owner: string;
let member: string;
let guest: string;
let board: string;
let column: string;

async function createUser(name: string): Promise<string> {
  const user = await User.create({
    name,
    email: `${name.toLowerCase()}@example.com`,
    provider: "credentials",
    passwordHash,
  });
  return user.id;
}

const invite = (email: string, by = owner) =>
  run(by, `inviteMember(boardId: "${board}", email: "${email}") { id email expiresAt }`);

const memberIds = async () =>
  (await Board.findById(board).lean())!.memberIds.map(String).sort();

beforeAll(async () => {
  await connectDB();
  await Promise.all([Invitation.init(), User.init()]);
  passwordHash = await hashPassword(PASSWORD);
});
beforeEach(async () => {
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
  [owner, member, guest] = [
    await createUser("Owner"),
    await createUser("Member"),
    await createUser("Guest"),
  ];
  board = (await Board.create({ name: "Plans", ownerId: owner, memberIds: [owner, member] })).id;
  column = (await Column.create({ name: "To Do", boardId: board, order: 0 })).id;
});
afterAll(async () => {
  await server.stop();
  await mongoose.disconnect();
});

describe("invitations", () => {
  it("answers the same for registered and unknown addresses and adds nobody", async () => {
    const known = await invite("Guest@example.com");
    const unknown = await invite("nobody@example.com");
    expect(known).toEqual({
      id: expect.any(String),
      email: "guest@example.com",
      expiresAt: expect.any(String),
    });
    expect(Object.keys(unknown)).toEqual(Object.keys(known));
    const days = (Date.parse(known.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeCloseTo(7, 1);
    expect(await memberIds()).toEqual([owner, member].sort());
  });

  it("makes the invited person a member once they accept", async () => {
    const { id } = await invite("guest@example.com");
    expect(await query(guest, `myInvitations { id boardName invitedByName }`)).toEqual([
      { id, boardName: "Plans", invitedByName: "Owner" },
    ]);
    expect(await run(guest, `acceptInvitation(invitationId: "${id}") { id }`)).toEqual({ id: board });
    expect(await memberIds()).toEqual([owner, member, guest].sort());
    expect(await query(guest, `myInvitations { id }`)).toEqual([]);
    // It works only once.
    expect(await run(guest, `acceptInvitation(invitationId: "${id}") { id }`)).toBe("NOT_FOUND");
  });

  it("cannot be seen, accepted or declined by someone else", async () => {
    const { id } = await invite("nobody@example.com");
    expect(await query(guest, `myInvitations { id }`)).toEqual([]);
    expect(await run(guest, `acceptInvitation(invitationId: "${id}") { id }`)).toBe("NOT_FOUND");
    expect(await run(guest, `declineInvitation(invitationId: "${id}")`)).toBe("NOT_FOUND");
    expect(await memberIds()).toEqual([owner, member].sort());
    expect((await Invitation.findById(id).lean())!.status).toBe("pending");
  });

  it("ends after 7 days, until the owner invites again", async () => {
    const { id } = await invite("guest@example.com");
    await Invitation.updateOne({ _id: id }, { expiresAt: new Date(Date.now() - 1000) });
    expect(await query(guest, `myInvitations { id }`)).toEqual([]);
    expect(await query(owner, `boardInvitations(boardId: "${board}") { id }`)).toEqual([]);
    expect(await run(guest, `acceptInvitation(invitationId: "${id}") { id }`)).toBe("NOT_FOUND");
    expect(await memberIds()).toEqual([owner, member].sort());

    await invite("guest@example.com");
    expect(await query(guest, `myInvitations { id }`)).toHaveLength(1);
  });

  it("can be declined by the guest and cancelled by the owner", async () => {
    const first = await invite("guest@example.com");
    expect(await run(guest, `declineInvitation(invitationId: "${first.id}")`)).toBe(true);
    const second = await invite("guest@example.com");
    expect(await query(owner, `boardInvitations(boardId: "${board}") { id email }`)).toEqual([
      { id: second.id, email: "guest@example.com" },
    ]);
    expect(await run(member, `cancelInvitation(invitationId: "${second.id}")`)).toBe("FORBIDDEN");
    expect(await run(owner, `cancelInvitation(invitationId: "${second.id}")`)).toBe(true);
    for (const { id } of [first, second]) {
      expect(await run(guest, `acceptInvitation(invitationId: "${id}") { id }`)).toBe("NOT_FOUND");
    }
  });

  it("keeps one pending invitation per address, also for parallel requests", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => invite("guest@example.com")));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await Invitation.countDocuments()).toBe(1);
  });

  it("rejects people who are members already", async () => {
    expect(await invite("member@example.com")).toBe("BAD_USER_INPUT");
  });

  it("is limited per user", async () => {
    const results = [];
    for (let i = 0; i < 31; i++) results.push(await invite(`p${i}@example.com`));
    expect(results[29]).toHaveProperty("id");
    expect(results[30]).toBe("RATE_LIMITED");
  });
});

describe("password and sessions", () => {
  const change = (current: string, next: string) =>
    run(member, `changePassword(currentPassword: "${current}", newPassword: "${next}")`);
  const readUser = async () => (await User.findById(member).select("+passwordHash").lean())!;

  it("changes the password only with the current one", async () => {
    expect(await change("wrong-passphrase", NEW_PASSWORD)).toBe("BAD_USER_INPUT");
    expect((await readUser()).passwordHash).toBe(passwordHash);
    expect(await change(PASSWORD, "short")).toBe("BAD_USER_INPUT");
    expect(await change(PASSWORD, NEW_PASSWORD)).toBe(true);
    const user = await readUser();
    expect(await verifyPassword(NEW_PASSWORD, user.passwordHash)).toBe(true);
    expect(user.sessionVersion).toBe(1);
  });

  it("raises the session version when signing out everywhere", async () => {
    // Accounts created before this feature have no version yet.
    await User.collection.updateMany({}, { $unset: { sessionVersion: 1 } });
    expect(await run(member, `signOutEverywhere`)).toBe(true);
    expect((await readUser()).sessionVersion).toBe(1);
  });

  it("limits password guesses, also when they alternate between actions", async () => {
    for (let i = 0; i < 5; i++) {
      expect(await change("wrong-passphrase", NEW_PASSWORD)).toBe("BAD_USER_INPUT");
      expect(await run(member, `deleteAccount(password: "wrong-passphrase")`)).toBe("BAD_USER_INPUT");
    }
    expect(await change(PASSWORD, NEW_PASSWORD)).toBe("RATE_LIMITED");
    expect(await run(member, `deleteAccount(password: "${PASSWORD}")`)).toBe("RATE_LIMITED");
  });

  it("writes the audit log without a board and without passwords", async () => {
    await change("wrong-passphrase", NEW_PASSWORD);
    await change(PASSWORD, NEW_PASSWORD);
    await run(member, `signOutEverywhere`);
    const entries = await AuditLog.find().sort({ createdAt: 1 }).lean();
    expect(entries.map((e) => [e.action, String(e.actorId)])).toEqual([
      ["auth.password_check_failed", member],
      ["auth.password_changed", member],
      ["auth.sessions_revoked", member],
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/passphrase|\$2b\$/);
  });
});

describe("board management", () => {
  it("renames a board", async () => {
    expect(await run(owner, `renameBoard(boardId: "${board}", name: " New ") { name }`)).toEqual({ name: "New" });
  });

  it("transfers a board to a member only; the old owner stays a member", async () => {
    const transfer = (to: string) =>
      run(owner, `transferBoard(boardId: "${board}", userId: "${to}") { ownerId }`);
    expect(await transfer(guest)).toBe("BAD_USER_INPUT");
    expect(await transfer(member)).toEqual({ ownerId: member });
    expect(await memberIds()).toEqual([owner, member].sort());
    expect(await transfer(owner)).toBe("FORBIDDEN");
  });

  it("deletes a board with everything in it, and nothing else", async () => {
    const other = await Board.create({ name: "Other", ownerId: owner, memberIds: [owner] });
    const fill = async (boardId: string) => {
      const col = await Column.create({ name: "C", boardId, order: 1 });
      const card = await Card.create({ title: "Card", boardId, columnId: col.id, order: 0 });
      await Comment.create({ cardId: card._id, text: "Hi", authorName: "Owner" });
      await Activity.create({ cardId: card._id, type: "created", text: "x", actorName: "Owner" });
      await Subtask.create({ cardId: card._id, title: "S" });
      await Sprint.create({ boardId, name: "S", startDate: new Date(), endDate: new Date() });
      await Invitation.create({ boardId, email: "x@example.com", invitedBy: owner, expiresAt: new Date() });
    };
    await fill(board);
    await fill(other.id);
    expect(await run(owner, `deleteBoard(boardId: "${board}")`)).toBe(true);
    for (const model of [Board, Column, Card, Comment, Activity, Subtask, Sprint, Invitation]) {
      expect(await (model as typeof Board).countDocuments(), model.modelName).toBe(1);
    }
  });
});

describe("deleting an account", () => {
  const remove = (userId: string, password = PASSWORD) =>
    run(userId, `deleteAccount(password: "${password}")`);

  it("is refused while the user still owns a board", async () => {
    expect(await remove(owner)).toBe("BAD_USER_INPUT");
    expect(await User.countDocuments()).toBe(3);
    await run(owner, `transferBoard(boardId: "${board}", userId: "${member}") { id }`);
    expect(await remove(owner)).toBe(true);
    expect(await memberIds()).toEqual([member]);
  });

  it("needs the password", async () => {
    expect(await remove(guest, "wrong-passphrase")).toBe("BAD_USER_INPUT");
    expect(await User.exists({ _id: guest })).toBeTruthy();
  });

  it("removes memberships, assignments and the name", async () => {
    const created = await run(
      owner,
      `createCard(columnId: "${column}", input: { title: "Card", assigneeId: "${member}" }) { id }`
    );
    await run(owner, `updateCard(cardId: "${created.id}", input: { assigneeId: null }) { id }`);
    await run(owner, `updateCard(cardId: "${created.id}", input: { assigneeId: "${member}" }) { id }`);
    await run(member, `addComment(cardId: "${created.id}", text: "Hello") { id }`);
    await run(member, `addSubtask(cardId: "${created.id}", title: "Step") { id }`);
    await Invitation.create({ boardId: board, email: "member@example.com", invitedBy: owner, expiresAt: new Date() });

    expect(await remove(member)).toBe(true);

    expect(await User.exists({ _id: member })).toBeNull();
    expect(await memberIds()).toEqual([owner]);
    expect(await Card.findById(created.id).lean()).toMatchObject({
      assigneeId: null,
      assigneeInitials: "",
      assigneeColor: "bg-gray-500",
    });
    const feed = await query(owner, `activityFeed(cardId: "${created.id}") { text actorName }`);
    expect(feed).toContainEqual({ text: "Hello", actorName: "Deleted user" });
    expect(feed).toContainEqual({ text: "Assigned to Deleted user", actorName: "Owner" });
    expect(JSON.stringify(feed)).not.toContain("Member");
    expect(await Invitation.countDocuments()).toBe(0);
  });

  it("never leaves a board without an owner when both happen at once", async () => {
    const results = await Promise.all([
      remove(member),
      run(owner, `transferBoard(boardId: "${board}", userId: "${member}") { id }`),
      run(member, `createBoard(name: "New") { id }`),
    ]);
    const users = new Set((await User.find().lean()).map((u) => String(u._id)));
    for (const b of await Board.find().lean()) {
      expect(users.has(String(b.ownerId)), JSON.stringify(results)).toBe(true);
    }
  });
});
