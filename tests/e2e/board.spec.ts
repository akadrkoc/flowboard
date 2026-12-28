import { test } from "@playwright/test";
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
