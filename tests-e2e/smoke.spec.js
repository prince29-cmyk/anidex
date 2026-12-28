// @ts-check
const { test, expect } = require("@playwright/test");

// These cover the shell and client logic only — no assertions on live AniList data.

test("home loads with the right title", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/AniDex/);
  await expect(page.locator(".logo")).toContainText("AniDex");
});

test("theme toggle switches and persists", async ({ page }) => {
  await page.goto("/");
  await page.click("#themeToggle");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
});

test("navigates to the Quiz view", async ({ page }) => {
  await page.goto("/");
  await page.click('#mainNav button[data-view="quiz"]');
  await expect(page.locator("#quizStart")).toBeVisible();
  await expect(page).toHaveURL(/#quiz$/);
});

test("navigates to the Chat view and shows the empty state", async ({ page }) => {
  await page.goto("/");
  await page.click('#mainNav button[data-view="chat"]');
  await expect(page.locator(".chat-empty")).toBeVisible();
});

test("My List starts empty", async ({ page }) => {
  await page.goto("/#favorites");
  await expect(page.locator(".empty-list")).toContainText("empty");
});

test("settings panel opens and closes", async ({ page }) => {
  await page.goto("/");
  await page.click("#settingsBtn");
  await expect(page.locator("#settingsPanel")).toBeVisible();
  await page.click("#settingsClose");
  await expect(page.locator("#settingsPanel")).toBeHidden();
});

test("deep link to a view works", async ({ page }) => {
  await page.goto("/#calendar");
  await expect(page.locator("#view-calendar")).toBeVisible();
});
