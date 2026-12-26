import { expect, test } from "./fixtures.ts";

test("the main page reports the API as online", async ({ page, workbench }) => {
  await workbench.open();
  await workbench.newTabButton("Main section").click();
  await expect(page).toHaveTitle("e2e - Develop");
  await expect(page.getByRole("main")).toContainText("API online");
});

test("the main page reports the API as offline when it returns an error", async ({ page, workbench }) => {
  await page.route("**/api/health", (route) => route.fulfill({ status: 500 }));
  await workbench.open();
  await workbench.newTabButton("Main section").click();
  await expect(page.getByRole("main")).toContainText("API offline");
});

test("the main page reports the API as offline when it cannot be reached", async ({ page, workbench }) => {
  await page.route("**/api/health", (route) => route.abort());
  await workbench.open();
  await workbench.newTabButton("Main section").click();
  await expect(page.getByRole("main")).toContainText("API offline");
});
