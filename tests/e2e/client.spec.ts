import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  addCard,
  afterMutation,
  cards,
  column,
  drag,
  expectCards,
  newAccount,
  openSession,
  register,
  settledBox,
} from "./helpers";

/** A new account with the given cards in "To Do". */
async function openBoard(browser: Browser, ...titles: string[]): Promise<Page> {
  const page = await openSession(browser);
  await register(page, newAccount("Ada"));
  for (const title of titles) await addCard(page, "To Do", title);
  return page;
}

/** An owner and a member, each in their own browser, with the same board open. */
async function openSharedBoard(browser: Browser, ...titles: string[]) {
  const account = newAccount("Berk");
  const member = await openSession(browser);
  await register(member, account);
  const ownBoard = member.url();

  const owner = await openBoard(browser, ...titles);
  await owner.getByRole("button", { name: "Manage board members" }).click();
  await owner.getByPlaceholder(/email/i).fill(account.email);
  await afterMutation(owner, "inviteMember", () =>
    owner.getByPlaceholder(/email/i).press("Enter")
  );
  await owner.getByRole("button", { name: "Close members panel" }).click();
  await member.goto(owner.url());
  await expectCards(member, "To Do", titles);
  return { owner, member, ownBoard };
}

/** Counts requests that contain the given mutation. */
function countRequests(page: Page, mutation: string) {
  const counter = { count: 0 };
  page.on("request", (request) => {
    if (request.postData()?.includes(`${mutation}(`)) counter.count++;
  });
  return counter;
}

/** Makes the server's answer to matching requests an error. */
const failRequests = (page: Page, text: string) =>
  page.route("**/api/graphql", (route) =>
    route.request().postData()?.includes(text)
      ? route.fulfill({ json: { errors: [{ message: "Rejected by test" }] } })
      : route.fallback()
  );

test.describe("drag and drop", () => {
  test("a card moved within its column stays there after a reload", async ({ browser }) => {
    const page = await openBoard(browser, "A", "B", "C");
    await afterMutation(page, "moveCard", () =>
      drag(page, cards(page, "To Do").nth(0), cards(page, "To Do").nth(2))
    );
    await expectCards(page, "To Do", ["B", "C", "A"]);
    await afterMutation(page, "moveCard", () =>
      drag(page, cards(page, "To Do").nth(1), cards(page, "To Do").nth(0))
    );
    await expectCards(page, "To Do", ["C", "B", "A"]);
    // Dropped on the free space below the cards.
    await afterMutation(page, "moveCard", () =>
      drag(page, cards(page, "To Do").nth(0), column(page, "To Do"))
    );
    await expectCards(page, "To Do", ["B", "A", "C"]);
    await page.reload();
    await expectCards(page, "To Do", ["B", "A", "C"]);
  });

  test("a filter does not change where a card lands", async ({ browser }) => {
    const page = await openBoard(browser, "x1", "hidden", "x2", "x3");
    const search = page.getByPlaceholder("Search cards...").first();
    await search.fill("x");
    await expectCards(page, "To Do", ["x1", "x2", "x3"]);
    await afterMutation(page, "moveCard", () =>
      drag(page, cards(page, "To Do").nth(0), cards(page, "To Do").nth(1))
    );
    await expectCards(page, "To Do", ["x2", "x1", "x3"]);
    await search.fill("");
    await expectCards(page, "To Do", ["hidden", "x2", "x1", "x3"]);
    await page.reload();
    await expectCards(page, "To Do", ["hidden", "x2", "x1", "x3"]);
  });

  test("a cancelled drag puts the card back", async ({ browser }) => {
    const page = await openBoard(browser, "A", "B", "C");
    const requests = countRequests(page, "moveCard");
    const review = (await column(page, "Review").boundingBox())!;
    const startDrag = async () => {
      const from = await settledBox(cards(page, "To Do").nth(1));
      await page.mouse.move(from.x + 40, from.y + 20);
      await page.mouse.down();
      await page.mouse.move(review.x + 100, review.y + 300, { steps: 15 });
      await expectCards(page, "Review", ["B"]);
    };

    await startDrag();
    await page.keyboard.press("Escape");
    await expectCards(page, "To Do", ["A", "B", "C"]);
    await page.mouse.up();

    // Dropped on the toolbar, outside of every column.
    await startDrag();
    await page.mouse.move(review.x + 100, 5, { steps: 15 });
    await page.mouse.up();
    await expectCards(page, "To Do", ["A", "B", "C"]);
    await expectCards(page, "Review", []);
    expect(requests.count).toBe(0);
  });

  test("cards can be sorted and opened with the keyboard", async ({ browser }) => {
    const page = await openBoard(browser, "A", "B", "C");
    await cards(page, "To Do").nth(0).focus();
    await page.keyboard.press("Space");
    await page.waitForTimeout(200);
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(300);
    await afterMutation(page, "moveCard", () => page.keyboard.press("Space"));
    await expectCards(page, "To Do", ["B", "A", "C"]);
    await expect(page.getByPlaceholder("Task title")).toHaveCount(0);

    await cards(page, "To Do").nth(2).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByPlaceholder("Task title")).toHaveValue("C");
  });
});

test("a rejected change returns to the server's state", async ({ browser }) => {
  const page = await openBoard(browser, "A", "B");
  await failRequests(page, "moveCard(");
  await drag(page, cards(page, "To Do").nth(0), column(page, "Review"));
  await expect(page.getByRole("alert").filter({ hasText: "Rejected by test" })).toBeVisible();
  await expectCards(page, "To Do", ["A", "B"]);
  await expectCards(page, "Review", []);
});

test("a board without access shows a clear message", async ({ browser }) => {
  const other = await openBoard(browser);
  const page = await openBoard(browser);
  const ownBoard = page.url();
  const unavailable = [other.url(), new URL("/board/0123456789abcdef01234567", ownBoard).href, new URL("/board/nonsense", ownBoard).href];
  for (const url of unavailable) {
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "Board not available" })).toBeVisible();
  }
  // It was not remembered as the last board.
  await page.getByRole("link", { name: "Go to my boards" }).click();
  await expect(page).toHaveURL(ownBoard);
  await expect(column(page, "To Do")).toBeVisible();
});

test("a failed board list does not create a new board", async ({ browser }) => {
  const page = await openBoard(browser);
  const ownBoard = page.url();
  const created = countRequests(page, "createBoard");
  await failRequests(page, "query GetBoards");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(created.count).toBe(0);
  await page.unroute("**/api/graphql");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page).toHaveURL(ownBoard);
});

test("members only see the actions they may use", async ({ browser }) => {
  const { owner, member, ownBoard } = await openSharedBoard(browser);
  for (const page of [owner, member]) {
    await page.getByRole("button", { name: "Manage board members" }).click();
    await expect(page.getByText("Members (2)")).toBeVisible();
  }
  await expect(owner.getByRole("button", { name: /^Remove / })).toHaveCount(1);
  await expect(owner.getByRole("button", { name: "Remove Berk" })).toBeVisible();
  await expect(owner.getByRole("button", { name: "Leave board" })).toHaveCount(0);
  await expect(member.getByRole("button", { name: /^Remove / })).toHaveCount(0);
  await expect(member.getByPlaceholder(/email/i)).toHaveCount(0);

  // Declining the question changes nothing.
  const removals = countRequests(owner, "removeMember");
  owner.once("dialog", (dialog) => dialog.dismiss());
  await owner.getByRole("button", { name: "Remove Berk" }).click();
  await expect(owner.getByText("Members (2)")).toBeVisible();
  expect(removals.count).toBe(0);

  member.once("dialog", (dialog) => dialog.accept());
  await member.getByRole("button", { name: "Leave board" }).click();
  await expect(member).toHaveURL(ownBoard);
  await expect(owner.getByText("Members (1)")).toBeVisible();
});

test("deleting a column asks first", async ({ browser }) => {
  const page = await openBoard(browser);
  const remove = async (accept: boolean) => {
    page.once("dialog", (dialog) => (accept ? dialog.accept() : dialog.dismiss()));
    await column(page, "Review").getByRole("button", { name: "Column options" }).click();
    await column(page, "Review").getByRole("button", { name: "Delete" }).click();
  };
  await remove(false);
  await expect(column(page, "Review")).toBeVisible();
  await afterMutation(page, "deleteColumn", () => remove(true));
  await expect(column(page, "Review")).toHaveCount(0);
});

test("a new card is saved as the form shows it", async ({ browser }) => {
  const page = await openBoard(browser);
  const todo = column(page, "To Do");
  await todo.getByRole("button", { name: "Add card" }).click();
  await expect(todo.getByText("Ada (you)")).toBeVisible();
  await todo.getByPlaceholder("Card title...").fill("Mine");
  await afterMutation(page, "createCard", () =>
    todo.getByRole("button", { name: "Add card" }).click()
  );
  await page.reload();
  await expect(cards(page, "To Do").first().getByTitle("A", { exact: true })).toBeVisible();
  await expect(cards(page, "To Do").first().getByText("Frontend")).toHaveCount(0);

  await cards(page, "To Do").first().click();
  await afterMutation(page, "updateCard", async () => {
    await page.getByPlaceholder("Task title").fill("Renamed");
    await page.getByPlaceholder("Task title").press("Enter");
  });
  await page.goto(page.url().split("?")[0]);
  await expectCards(page, "To Do", ["Renamed"]);
  await expect(cards(page, "To Do").first().getByText("Frontend")).toHaveCount(0);
});

test("two people editing different fields keep both changes", async ({ browser }) => {
  const { owner, member } = await openSharedBoard(browser, "Task");
  for (const page of [owner, member]) {
    await cards(page, "To Do").first().click();
    await expect(page.getByPlaceholder("Task title")).toHaveValue("Task");
  }
  await member.getByPlaceholder("Add a description...").fill("From Berk");
  await afterMutation(owner, "updateCard", async () => {
    await owner.getByPlaceholder("Task title").fill("From Ada");
    await owner.getByPlaceholder("Task title").press("Enter");
  });
  await expect(member.getByPlaceholder("Task title")).toHaveValue("From Ada");
  await afterMutation(member, "updateCard", () =>
    member.getByPlaceholder("Add a description...").blur()
  );
  await owner.reload();
  await expect(owner.getByPlaceholder("Task title")).toHaveValue("From Ada");
  await expect(owner.getByPlaceholder("Add a description...")).toHaveValue("From Berk");
});

test("undo brings back all cards of a bulk delete", async ({ browser }) => {
  const page = await openBoard(browser, "A", "B", "C");
  await page.getByTitle("Select multiple cards").click();
  // dnd-kit marks cards as disabled while selecting, but they can be clicked.
  for (const i of [0, 1]) await cards(page, "To Do").nth(i).click({ force: true });
  await page.getByTitle("Delete selected").click();
  await afterMutation(page, "deleteCards", () =>
    page.getByRole("button", { name: "Confirm" }).click()
  );
  await expect(page.getByText("Deleted 2 cards")).toBeVisible();
  await afterMutation(page, "restoreCards", () =>
    page.getByRole("button", { name: "Undo" }).click()
  );
  await page.reload();
  await expectCards(page, "To Do", ["C", "A", "B"]);
});

test("every column has its status color", async ({ browser }) => {
  const page = await openBoard(browser);
  for (const name of ["To Do", "In Progress", "Review", "Done"]) {
    const dot = column(page, name).locator("span.rounded-full").first();
    await expect(dot).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
});
