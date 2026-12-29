import type { Page } from "@playwright/test";
import { git } from "../packages/server/src/test-repository.ts";
import type { Updates } from "../packages/server/src/updates.ts";
import { expect, test, WORKSPACE, type Workbench } from "./fixtures.ts";

const UPDATES: Updates = {
  version: null,
  latestVersion: null,
  checkedAt: null,
  isCheckDue: false,
  isAvailable: false,
  isService: false,
  isInstalling: false,
  installError: null,
};

async function openAbout(page: Page, workbench: Workbench) {
  await workbench.menuButton("Help").click();
  await workbench.menuItems("Help").filter({ hasText: "About" }).click();
  return page.getByRole("dialog", { name: "mp-dev" });
}

test.beforeEach(async ({ page }) => {
  // The real one would ask GitHub.
  await page.route("**/api/updates", (route) => route.fulfill({ json: UPDATES }));
});

test("the Help menu opens what there is to know about the server, which can be closed", async ({
  page,
  workbench,
}) => {
  await workbench.open();
  const modal = await openAbout(page, workbench);
  const commit = git(".", "rev-parse", "HEAD").trim();
  await expect(modal.getByText("Development build")).toHaveText(`Development build · ${commit.slice(0, 7)}`);
  await expect(modal.getByText("Latest version unknown")).toBeVisible();
  await expect(modal.getByText("Never checked")).toBeVisible();
  await expect(modal.getByRole("term")).toHaveText([
    "Workspaces",
    "Worktrees",
    "Sessions",
    "Open files",
    "Terminals",
    "Busy",
  ]);
  await expect(modal.getByRole("definition")).toHaveText(["1", "1", "1", "0", "1", "0"]);
  await expect(modal.getByRole("link", { name: "Repository" })).toHaveAttribute(
    "href",
    "https://github.com/manualpilot/dev",
  );
  await expect(modal.getByRole("link", { name: "Documentation" })).toHaveAttribute(
    "href",
    "https://manualpilot.github.io/dev/",
  );

  await modal.getByRole("button", { name: "Close" }).click();
  await expect(modal).toHaveCount(0);
});

test("the whole hash of the commit can be copied", async ({ page, context, workbench }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await workbench.open();
  const modal = await openAbout(page, workbench);
  await modal.getByRole("button", { name: "Copy commit" }).click();
  await expect(modal.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(git(".", "rev-parse", "HEAD").trim());
});

test("it counts what is open each time that it opens", async ({ page, workbench }) => {
  await workbench.open();
  await workbench.addTab("Main section", 1);
  await workbench.addTab("Main section", 2);
  await workbench.addTab("Bottom panel", 1);
  const modal = await openAbout(page, workbench);
  const counts = modal.getByRole("definition");
  await expect(counts).toHaveText(["1", "1", "1", "2", "1", "0"]);
  await modal.getByRole("button", { name: "Close" }).click();
  await expect(modal).toHaveCount(0);

  await workbench.viewInput("Bottom panel", "Terminal 1").focus();
  await page.keyboard.type("sleep 60\n");
  // The program can take a moment to start.
  await expect(async () => {
    await openAbout(page, workbench);
    try {
      await expect(counts.last()).toHaveText("1", { timeout: 500 });
    } finally {
      await modal.getByRole("button", { name: "Close" }).click();
      await expect(modal).toHaveCount(0);
    }
  }).toPass();
});

test("the modal says so when the server does not send its details", async ({ page, workbench }) => {
  await page.route("**/api/about", (route) => route.abort());
  await workbench.open();
  const modal = await openAbout(page, workbench);
  await expect(modal.getByRole("alert")).toHaveText("The server did not send its details");
});

test("the Help menu opens the documentation in a new tab", async ({ page, context, workbench }) => {
  // The tests do not depend on the site itself.
  await context.route("https://manualpilot.github.io/**", (route) => route.fulfill({ body: "The docs" }));
  await workbench.open();
  await workbench.menuButton("Help").click();
  const opened = context.waitForEvent("page");
  await workbench.menuItems("Help").filter({ hasText: "Documentation" }).click();
  await expect(await opened).toHaveURL("https://manualpilot.github.io/dev/");
  await expect(page).toHaveURL(WORKSPACE);
  await expect(page.getByRole("menu")).toHaveCount(0);
});
