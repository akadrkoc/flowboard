import { expect, test } from "@playwright/test";
import { column, login, newAccount, openSession, register } from "./helpers";

test("an account created in one browser can sign in from another", async ({ browser }) => {
  const account = newAccount("Ada");
  const first = await openSession(browser);
  await register(first, account);
  const boardUrl = first.url();

  const second = await openSession(browser);
  await second.goto(boardUrl);
  await expect(second).toHaveURL(/\/login/);

  await login(second, account.email, "wrong-password");
  await expect(second.getByText("Invalid email or password")).toBeVisible();

  await login(second, account.email, account.password);
  await expect(column(second, "To Do")).toBeVisible();
  expect(new URL(second.url()).pathname).toBe(new URL(boardUrl).pathname);
});

test("registration explains why a password is rejected", async ({ browser }) => {
  const page = await openSession(browser);
  const account = { ...newAccount("Weak"), password: "password123" };
  await page.goto("/register");
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("This password is too common")).toBeVisible();
});
