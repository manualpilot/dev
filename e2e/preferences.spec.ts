import { join } from "node:path";
import { expect, test } from "./fixtures.ts";

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
});

test("the File menu opens the preferences, which can be closed", async ({ page, root, workbench }) => {
  const { modal, categories, worktreeInput, saveButton, closeButton } = await workbench.openPreferences();
  await expect(categories).toHaveText(["Git"]);
  await expect(categories).toHaveAttribute("aria-current", "true");
  await expect(worktreeInput).toHaveValue(join(root, "config/mp-develop/worktrees"));
  await expect(saveButton).toBeDisabled();
  await closeButton.click();
  await expect(modal).toHaveCount(0);
  await workbench.openPreferences();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});

test("new worktrees go in the directory from the preferences", async ({ page, root, workbench }) => {
  const { modal, worktreeInput, saveButton } = await workbench.openPreferences();
  const directory = join(root, "trees");
  await worktreeInput.fill(`${directory}/`);
  await saveButton.click();
  // As the server has saved it.
  await expect(worktreeInput).toHaveValue(directory);
  await expect(worktreeInput).toBeFocused();
  await expect(saveButton).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);

  await workbench.newSessionButton().click();
  await workbench.newSession().branchInput.fill("a");
  await expect(workbench.newSession().worktreeInput).toHaveValue(join(directory, "e2e-a"));

  await page.reload();
  await workbench.openPreferences();
  await expect(worktreeInput).toHaveValue(directory);
});

test("a path that is not complete is not saved", async ({ page, root, workbench }) => {
  const { modal, worktreeInput } = await workbench.openPreferences();
  await worktreeInput.fill("trees");
  await worktreeInput.press("Enter");
  await expect(worktreeInput).toHaveAccessibleDescription("Enter the full path, starting with / or ~");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await workbench.openPreferences();
  await expect(worktreeInput).toHaveValue(join(root, "config/mp-develop/worktrees"));
});

test("the modal says so when the server fails", async ({ page, workbench }) => {
  const { modal, worktreeInput, saveButton, closeButton } = await workbench.openPreferences();
  await expect(worktreeInput).toBeVisible();
  await page.route("**/api/preferences**", (route) => route.abort());
  await page.route("**/api/preferences/**", (route) => route.abort());
  await worktreeInput.fill("/srv");
  await saveButton.click();
  await expect(worktreeInput).toHaveAccessibleDescription("The server could not save this");
  await closeButton.click();
  await expect(modal).toHaveCount(0);
  await workbench.openPreferences();
  await expect(modal.getByRole("alert")).toHaveText("The server did not send the preferences");
});
