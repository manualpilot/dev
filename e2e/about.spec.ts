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
  await expect(modal.getByRole("row")).toHaveText([
    "VersionDevelopment",
    `Commit${git(".", "rev-parse", "HEAD").slice(0, 7)}`,
    "Latest versionUnknown",
    "Last checkedNever",
    "Workspaces1",
    "Worktrees1",
    "Connected sessions1",
    "Open files0",
    "Open terminals1",
    "Busy terminals0",
  ]);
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

test("it counts what is open each time that it opens", async ({ page, workbench }) => {
  await workbench.open();
  await workbench.addTab("Main section", 1);
  await workbench.addTab("Main section", 2);
  await workbench.addTab("Bottom panel", 1);
  const modal = await openAbout(page, workbench);
  const row = (name: string) => modal.getByRole("row").filter({ hasText: name });
  await expect(row("Open files")).toHaveText("Open files2");
  await expect(row("Open terminals")).toHaveText("Open terminals1");
  await expect(row("Busy terminals")).toHaveText("Busy terminals0");
  await modal.getByRole("button", { name: "Close" }).click();
  await expect(modal).toHaveCount(0);

  await workbench.viewInput("Bottom panel", "Terminal 1").focus();
  await page.keyboard.type("sleep 60\n");
  // The program can take a moment to start.
  await expect(async () => {
    await openAbout(page, workbench);
    try {
      await expect(row("Busy terminals")).toHaveText("Busy terminals1", { timeout: 500 });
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
