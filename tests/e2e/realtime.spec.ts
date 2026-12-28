import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  addCard,
  afterMutation,
  cards,
  column,
  drag,
  expectCards,
  login,
  newAccount,
  openSession,
  register,
} from "./helpers";

/** An owner and a member, each in their own browser, with the same board open. */
async function openSharedBoard(browser: Browser, prepareMember?: (page: Page) => Promise<void>) {
  const memberAccount = newAccount("Berk");
  const member = await openSession(browser);
  await register(member, memberAccount);

  const owner = await openSession(browser);
  await register(owner, newAccount("Ada"));
  await owner.getByRole("button", { name: "Manage board members" }).click();
  await owner.getByPlaceholder(/email/i).fill(memberAccount.email);
  await afterMutation(owner, "inviteMember", () =>
    owner.getByPlaceholder(/email/i).press("Enter")
  );
  await owner.getByRole("button", { name: "Close members panel" }).click();

  await prepareMember?.(member);
  await member.goto(owner.url());
  await expect(column(member, "To Do")).toBeVisible();
  return { owner, member, memberAccount };
}

test("changes appear in the other browser without a reload", async ({ browser }) => {
  const { owner, member } = await openSharedBoard(browser);

  await addCard(owner, "To Do", "From Ada");
  await expectCards(member, "To Do", ["From Ada"]);
  await addCard(member, "To Do", "From Berk");
  await expectCards(owner, "To Do", ["From Ada", "From Berk"]);
  // Nobody sees their own card twice.
  await expectCards(member, "To Do", ["From Ada", "From Berk"]);

  await afterMutation(owner, "moveCard", () =>
    drag(owner, cards(owner, "To Do").first(), column(owner, "Review"))
  );
  await expectCards(member, "Review", ["From Ada"]);
  await expectCards(member, "To Do", ["From Berk"]);
});

test("comments and subtasks appear in an open task", async ({ browser }) => {
  const { owner, member } = await openSharedBoard(browser);
  await addCard(owner, "To Do", "Task");
  for (const page of [owner, member]) {
    await cards(page, "To Do").first().click();
    await expect(page.getByPlaceholder("Task title")).toHaveValue("Task");
  }

  await owner.getByPlaceholder("Add subtask...").fill("Step one");
  await owner.getByPlaceholder("Add subtask...").press("Enter");
  await expect(member.getByText("Step one", { exact: true })).toHaveCount(1);
  await expect(owner.getByText("Step one", { exact: true })).toHaveCount(1);

  await owner.getByPlaceholder(/comment/i).fill("Looks good");
  await owner.getByPlaceholder(/comment/i).press("Enter");
  await expect(member.getByText("Looks good")).toHaveCount(1);
  await expect(owner.getByText("Looks good")).toHaveCount(1);
});

test("a removed member is sent away and gets no more changes", async ({ browser }) => {
  const { owner, member, memberAccount } = await openSharedBoard(browser);
  const boardUrl = owner.url();
  await addCard(owner, "To Do", "Before");
  await expectCards(member, "To Do", ["Before"]);

  await owner.getByRole("button", { name: "Manage board members" }).click();
  // The remove button has no accessible name yet; it follows the member's details.
  const removeButton = owner
    .getByText(memberAccount.email)
    .locator("xpath=../following-sibling::button");
  await afterMutation(owner, "removeMember", () => removeButton.click());

  // Back on their own, empty board.
  await expect(member).not.toHaveURL(boardUrl);
  await expect(column(member, "To Do")).toBeVisible();
  await expectCards(member, "To Do", []);
});

test("changes made while offline appear after reconnecting", async ({ browser }) => {
  test.setTimeout(60_000);
  let dropConnection = () => {};
  let online = true;
  const { owner, member } = await openSharedBoard(browser, (page) =>
    page.routeWebSocket(/socket\.io/, (ws) => {
      if (!online) return ws.close();
      ws.connectToServer();
      dropConnection = () => ws.close();
    })
  );
  // The fallback transport would hide the lost connection.
  await member.route(/socket\.io.*transport=polling/, (route) =>
    online ? route.continue() : route.abort()
  );
  await addCard(owner, "To Do", "Live");
  await expectCards(member, "To Do", ["Live"]);
  // The reload after joining may ask again over HTTP, which stays available
  // here. Let it finish, so that only a reconnect can bring the missed card.
  await member.waitForTimeout(1500);

  online = false;
  dropConnection();
  await addCard(owner, "To Do", "Missed");
  await member.waitForTimeout(500);
  await expectCards(member, "To Do", ["Live"]);

  online = true;
  // Usually takes a second or two. If an attempt was cut off while offline,
  // Socket.io tries again only after its 20 second connection timeout.
  await expectCards(member, "To Do", ["Live", "Missed"], { timeout: 30_000 });
});

test("signing in again reconnects live updates", async ({ browser }) => {
  const { owner, member, memberAccount } = await openSharedBoard(browser);
  await member.context().clearCookies();
  await member.goto(owner.url());
  await login(member, memberAccount.email, memberAccount.password);
  await expect(column(member, "To Do")).toBeVisible();
  await member.goto(owner.url());
  await expect(column(member, "To Do")).toBeVisible();
  await addCard(owner, "To Do", "Again");
  await expectCards(member, "To Do", ["Again"]);
});
