import { randomInt, randomUUID } from "crypto";
import { expect, type Browser, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";

export interface Account {
  name: string;
  email: string;
  password: string;
}

export const newAccount = (name: string): Account => ({
  name,
  email: `${name.toLowerCase()}-${randomUUID()}@example.com`,
  password: "a-decent-passphrase",
});

/**
 * A separate browser session with its own cookies. Each one gets its own client
 * IP, because the rate limits are active in these tests too.
 */
export async function openSession(
  browser: Browser,
  options?: BrowserContextOptions
): Promise<Page> {
  const ip = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
  const context = await browser.newContext({
    ...options,
    extraHTTPHeaders: { "X-Forwarded-For": ip },
  });
  return context.newPage();
}

/** Registers through the form and waits for the automatically created board. */
export async function register(page: Page, account: Account): Promise<void> {
  await page.goto("/register");
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(column(page, "To Do")).toBeVisible();
}

export async function login(page: Page, email: string, password: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export const column = (page: Page, name: string): Locator =>
  page.getByTestId("kanban-column").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });

export const cards = (page: Page, columnName: string): Locator =>
  column(page, columnName).getByRole("button", { name: /^Open card: / });

/** Card titles of a column from top to bottom. */
export async function expectCards(
  page: Page,
  columnName: string,
  titles: string[],
  options?: { timeout: number }
) {
  const labels = titles.map((title) => `Open card: ${title}`);
  await expect
    .poll(() =>
      cards(page, columnName).evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("aria-label"))
      ),
      options
    )
    .toEqual(labels);
}

/** Runs an action and waits until the server has confirmed the mutation. */
export async function afterMutation(
  page: Page,
  mutation: string,
  action: () => Promise<void>
): Promise<void> {
  const response = page.waitForResponse(
    (res) =>
      res.url().endsWith("/api/graphql") &&
      (res.request().postData() ?? "").includes(`${mutation}(`)
  );
  await action();
  expect((await (await response).json()).errors).toBeUndefined();
}

/** The owner invites someone through the members panel. */
export async function invite(owner: Page, email: string): Promise<void> {
  await owner.getByRole("button", { name: "Manage board members" }).click();
  await owner.getByPlaceholder(/email/i).fill(email);
  await afterMutation(owner, "inviteMember", () =>
    owner.getByPlaceholder(/email/i).press("Enter")
  );
  await owner.getByRole("button", { name: "Close members panel" }).click();
}

/** Accepts the only invitation, which opens that board. */
export async function acceptInvitation(page: Page): Promise<void> {
  await page.reload();
  await page.getByRole("button", { name: "Invitations (1)" }).click();
  await afterMutation(page, "acceptInvitation", () =>
    page.getByRole("button", { name: "Accept" }).click()
  );
}

export async function addCard(page: Page, columnName: string, title: string) {
  const target = column(page, columnName);
  await target.getByRole("button", { name: "Add card" }).click();
  await target.getByPlaceholder("Card title...").fill(title);
  await afterMutation(page, "createCard", () =>
    target.getByRole("button", { name: "Add card" }).click()
  );
}

/** The position of an element once it has stopped moving; cards slide into place. */
export async function settledBox(locator: Locator) {
  // For 150 ms after a drop, the dragged copy still covers the card below it.
  await locator.page().waitForTimeout(250);
  let previous = (await locator.boundingBox())!;
  for (;;) {
    await locator.page().waitForTimeout(100);
    const current = (await locator.boundingBox())!;
    if (current.x === previous.x && current.y === previous.y) return current;
    previous = current;
  }
}

/** Drags with real mouse events; dnd-kit ignores HTML5 drag-and-drop. */
export async function drag(page: Page, source: Locator, target: Locator) {
  const from = await settledBox(source);
  const to = await settledBox(target);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
  await page.mouse.up();
}
