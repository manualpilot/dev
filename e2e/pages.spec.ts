import { expect, test } from "./fixtures.ts";

test("the main page reports the API as online", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Develop");
  await expect(page.getByRole("main")).toContainText("API online");
});

test("the main page reports the API as offline when it returns an error", async ({ page }) => {
  await page.route("**/api/health", (route) => route.fulfill({ status: 500 }));
  await page.goto("/");
  await expect(page.getByRole("main")).toContainText("API offline");
});

test("the main page reports the API as offline when it cannot be reached", async ({ page }) => {
  await page.route("**/api/health", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("main")).toContainText("API offline");
});
