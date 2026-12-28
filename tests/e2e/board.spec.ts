import { expect, test } from "@playwright/test";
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

test("cards added in one session appear in another after loading", async ({ browser }) => {
  const account = newAccount("Ada");
  const first = await openSession(browser);
  await register(first, account);
  await addCard(first, "To Do", "First");
  await addCard(first, "To Do", "Second");
  await expectCards(first, "To Do", ["First", "Second"]);

  const second = await openSession(browser);
  await second.goto("/login");
  await login(second, account.email, account.password);
  await expectCards(second, "To Do", ["First", "Second"]);
});

test("dragging between columns keeps its order after a reload", async ({ browser }) => {
  const page = await openSession(browser);
  await register(page, newAccount("Drag"));
  for (const title of ["A", "B", "C"]) await addCard(page, "To Do", title);

  await afterMutation(page, "moveCard", () =>
    drag(page, cards(page, "To Do").nth(1), column(page, "Review"))
  );
  await expectCards(page, "To Do", ["A", "C"]);
  await expectCards(page, "Review", ["B"]);

  // Dropped on an existing card, the moved one takes its place.
  await afterMutation(page, "moveCard", () =>
    drag(page, cards(page, "To Do").nth(0), cards(page, "Review").nth(0))
  );
  await expectCards(page, "Review", ["A", "B"]);

  await page.reload();
  await expectCards(page, "To Do", ["C"]);
  await expectCards(page, "Review", ["A", "B"]);
});

test("bulk move and delete survive a reload", async ({ browser }) => {
  const page = await openSession(browser);
  await register(page, newAccount("Bulk"));
  const titles = ["Card 1", "Card 2", "Card 3", "Card 4", "Card 5", "Card 6"];
  for (const title of titles) await addCard(page, "To Do", title);
  const select = async (columnName: string, count: number) => {
    await page.getByTitle("Select multiple cards").click();
    for (let i = 0; i < count; i++) {
      // dnd-kit marks cards as disabled while selecting, but they can be clicked.
      await cards(page, columnName).nth(i).click({ force: true });
    }
    await expect(page.getByText(`${count} selected`)).toBeVisible();
  };

  await select("To Do", 5);
  await page.getByTitle("Move to column").click();
  await afterMutation(page, "moveCards", () =>
    page.getByRole("button", { name: "Review", exact: true }).click()
  );
  await expectCards(page, "Review", titles.slice(0, 5));
  await page.reload();
  await expectCards(page, "Review", titles.slice(0, 5));
  await expectCards(page, "To Do", ["Card 6"]);

  await select("Review", 4);
  await page.getByTitle("Delete selected").click();
  await afterMutation(page, "deleteCards", () =>
    page.getByRole("button", { name: "Confirm" }).click()
  );
  await page.reload();
  await expectCards(page, "Review", ["Card 5"]);
});

test("a sprint shows the chosen dates west of UTC", async ({ browser }) => {
  const page = await openSession(browser, {
    timezoneId: "America/Los_Angeles",
    locale: "en-US",
  });
  await register(page, newAccount("Sprint"));
  await page.getByRole("button", { name: "Manage sprint" }).click();
  await page.getByPlaceholder("Sprint name...").fill("Launch");
  await page.locator('input[type="date"]').first().fill("2026-03-01");
  await page.locator('input[type="date"]').last().fill("2026-03-14");
  await afterMutation(page, "createSprint", () =>
    page.getByRole("button", { name: "Start new sprint" }).click()
  );
  await expect(page.getByText("3/1/2026 – 3/14/2026")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Manage sprint" }).click();
  await expect(page.getByText("3/1/2026 – 3/14/2026")).toBeVisible();
});
