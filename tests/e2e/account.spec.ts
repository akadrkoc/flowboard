import { expect, test } from "@playwright/test";
import {
  acceptInvitation,
  addCard,
  afterMutation,
  cards,
  column,
  expectCards,
  invite,
  login,
  newAccount,
  openSession,
  register,
} from "./helpers";

const NEW_PASSWORD = "another-passphrase";

test("changing the password keeps this browser and signs out the other", async ({ browser }) => {
  const account = newAccount("Ada");
  const first = await openSession(browser);
  await register(first, account);
  const boardUrl = first.url();
  // A second tab of the same browser, which must keep its live updates.
  const sameBrowser = await first.context().newPage();
  await sameBrowser.goto(boardUrl);
  await expect(column(sameBrowser, "To Do")).toBeVisible();

  const second = await openSession(browser);
  await second.goto("/login");
  await login(second, account.email, account.password);
  await expect(column(second, "To Do")).toBeVisible();

  await first.getByRole("button", { name: account.name }).click();
  await first.getByRole("link", { name: "Settings" }).click();
  await first.getByLabel("Current password").fill("wrong-passphrase");
  await first.getByLabel("New password").fill(NEW_PASSWORD);
  await first.getByRole("button", { name: "Change password" }).click();
  await expect(first.getByText("The current password is not correct")).toBeVisible();

  await first.getByLabel("Current password").fill(account.password);
  await first.getByRole("button", { name: "Change password" }).click();
  await expect(first.getByText(/Password changed/)).toBeVisible();

  // Nobody touches the other browser; it leaves the board by itself.
  await expect(second).toHaveURL(/\/login/, { timeout: 10_000 });

  await first.getByRole("link", { name: "Back to my boards" }).click();
  await expect(column(first, "To Do")).toBeVisible();
  await sameBrowser.waitForTimeout(3000);
  await addCard(first, "To Do", "Still here");
  await expectCards(sameBrowser, "To Do", ["Still here"]);
});

test("signing out on all devices ends this session too", async ({ browser }) => {
  const page = await openSession(browser);
  await register(page, newAccount("Ada"));
  await page.goto("/settings");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Sign out on all devices" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
});

test("an invitation can be cancelled, declined and accepted", async ({ browser }) => {
  const guestAccount = newAccount("Berk");
  const guest = await openSession(browser);
  await register(guest, guestAccount);
  const owner = await openSession(browser);
  await register(owner, newAccount("Ada"));

  await invite(owner, guestAccount.email);
  await owner.getByRole("button", { name: "Manage board members" }).click();
  await afterMutation(owner, "cancelInvitation", () =>
    owner.getByRole("button", { name: `Cancel invitation for ${guestAccount.email}` }).click()
  );
  await expect(owner.getByText(guestAccount.email)).toHaveCount(0);
  await owner.getByRole("button", { name: "Close members panel" }).click();
  await guest.reload();
  await expect(column(guest, "To Do")).toBeVisible();
  await expect(guest.getByRole("button", { name: /^Invitations/ })).toHaveCount(0);

  await invite(owner, guestAccount.email);
  await guest.reload();
  await guest.getByRole("button", { name: "Invitations (1)" }).click();
  await expect(guest.getByText("Ada invited you to My Board")).toBeVisible();
  await afterMutation(guest, "declineInvitation", () =>
    guest.getByRole("button", { name: "Decline" }).click()
  );
  await expect(guest.getByRole("button", { name: /^Invitations/ })).toHaveCount(0);

  await invite(owner, guestAccount.email);
  await acceptInvitation(guest);
  await expect(guest).toHaveURL(owner.url());
});

test("a removed assignee is not shown as the current user", async ({ browser }) => {
  const guestAccount = newAccount("Berk");
  const guest = await openSession(browser);
  await register(guest, guestAccount);
  const owner = await openSession(browser);
  await register(owner, newAccount("Ada"));
  await addCard(owner, "To Do", "Task");
  await invite(owner, guestAccount.email);
  await acceptInvitation(guest);
  await expect(guest).toHaveURL(owner.url());

  // The guest takes the card, then leaves the board.
  await cards(guest, "To Do").first().click();
  await guest.getByRole("button", { name: /\(you\)|Ada/ }).last().click();
  await afterMutation(guest, "updateCard", () =>
    guest.getByRole("option", { name: "Berk (you)" }).click()
  );
  await guest.goto(owner.url());
  await guest.getByRole("button", { name: "Manage board members" }).click();
  guest.once("dialog", (dialog) => dialog.accept());
  await afterMutation(guest, "removeMember", () =>
    guest.getByRole("button", { name: "Leave board" }).click()
  );

  await owner.reload();
  await cards(owner, "To Do").first().click();
  await expect(owner.getByRole("button", { name: "Former member" })).toBeVisible();
});

test("an account can be deleted after its board was handed over", async ({ browser }) => {
  const [adaAccount, berkAccount] = [newAccount("Ada"), newAccount("Berk")];
  const berk = await openSession(browser);
  await register(berk, berkAccount);
  const ada = await openSession(browser);
  await register(ada, adaAccount);
  await addCard(ada, "To Do", "Task");
  await invite(ada, berkAccount.email);
  await acceptInvitation(berk);
  await expectCards(berk, "To Do", ["Task"]);

  await ada.goto("/settings");
  await expect(ada.getByText("First transfer or delete the boards you own.")).toBeVisible();
  await ada.getByLabel("Name of My Board").fill("Shared plans");
  await ada.getByRole("button", { name: "Rename" }).click();
  await expect(berk.getByRole("button", { name: "Switch board" })).toHaveText("Shared plans");

  ada.on("dialog", (dialog) => dialog.accept());
  await ada.getByRole("button", { name: "Transfer Shared plans" }).click();
  await ada.getByRole("button", { name: "Berk", exact: true }).click();
  await expect(ada.getByText("You do not own any boards.")).toBeVisible();

  await ada.getByLabel("Confirm with your password").fill(adaAccount.password);
  await ada.getByRole("button", { name: "Delete my account" }).click();
  await expect(ada).toHaveURL(/\/login/);
  await login(ada, adaAccount.email, adaAccount.password);
  await expect(ada.getByText("Invalid email or password")).toBeVisible();

  // Berk owns the board now.
  await berk.getByRole("button", { name: "Manage board members" }).click();
  await expect(berk.getByRole("heading", { name: "Members (1)" })).toBeVisible();
  await expect(berk.getByPlaceholder(/email/i)).toBeVisible();
});

test("deleting a board sends its members home", async ({ browser }) => {
  const guestAccount = newAccount("Berk");
  const guest = await openSession(browser);
  await register(guest, guestAccount);
  const owner = await openSession(browser);
  await register(owner, newAccount("Ada"));
  const boardUrl = owner.url();
  await invite(owner, guestAccount.email);
  await acceptInvitation(guest);
  await expect(guest).toHaveURL(boardUrl);

  await owner.goto("/settings");
  owner.once("dialog", (dialog) => dialog.accept());
  await owner.getByRole("button", { name: "Delete My Board" }).click();
  await expect(owner.getByText("You do not own any boards.")).toBeVisible();
  await expect(guest).not.toHaveURL(boardUrl);
  await expect(column(guest, "To Do")).toBeVisible();
});
