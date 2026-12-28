import type { Page } from "@playwright/test";
import type { Updates } from "../packages/server/src/updates.ts";
import { expect, test, type Workbench } from "./fixtures.ts";

const TOOLTIP = "Auto update is only supported when running as a service";

const UP_TO_DATE: Updates = {
  version: "1.0",
  latestVersion: "1.0",
  checkedAt: new Date(2026, 0, 2, 15, 4).getTime(),
  isCheckDue: false,
  isAvailable: false,
  isService: true,
  isInstalling: false,
  installError: null,
};
const OUTDATED: Updates = { ...UP_TO_DATE, latestVersion: "1.1", isAvailable: true };

/** Answers in the place of the server, as the real one would ask GitHub, and is not a service. */
async function fakeUpdates(page: Page, first: Updates) {
  const server = {
    updates: first,
    /** What a check finds. It fails without this. */
    found: undefined as Updates | undefined,
    checks: 0,
    installs: 0,
  };
  await page.route("**/api/updates", (route) => route.fulfill({ json: server.updates }));
  await page.route("**/api/updates/check", (route) => {
    server.checks++;
    if (!server.found) return route.fulfill({ status: 502, json: { error: "GitHub is down" } });
    server.updates = server.found;
    return route.fulfill({ json: server.updates });
  });
  await page.route("**/api/updates/install", (route) => {
    server.installs++;
    server.updates = { ...server.updates, isInstalling: true };
    return route.fulfill({ json: server.updates });
  });
  return server;
}

async function openUpdates(page: Page, workbench: Workbench) {
  await workbench.menuButton("Help").click();
  await workbench.menuItems("Help").filter({ hasText: "About" }).click();
  const modal = page.getByRole("dialog", { name: "mp-dev" });
  return {
    modal,
    latestVersion: modal.getByRole("row", { name: "Latest version" }),
    lastChecked: modal.getByRole("row", { name: "Last checked" }),
    checkButton: modal.getByRole("button", { name: "Check for Updates" }),
    updateButton: modal.getByRole("button", { name: "Update", exact: true }),
    problem: modal.getByRole("alert"),
  };
}

test("a server that is not a service checks, but cannot update itself", async ({ page, workbench }) => {
  // The rest is up to the real server.
  let checks = 0;
  await page.route("**/api/updates/check", (route) => {
    checks++;
    return route.fulfill({ json: { ...OUTDATED, isService: false } });
  });
  await workbench.open();
  const { modal, latestVersion, lastChecked, updateButton } = await openUpdates(page, workbench);
  await expect(latestVersion).toHaveText("Latest version1.1");
  await expect(lastChecked).toHaveText(/^Last checkedJan 2, 2026, 3:04\sPM$/);
  expect(checks).toBe(1);

  await expect(updateButton).toBeDisabled();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await updateButton.hover();
  await expect(page.getByRole("tooltip")).toHaveText(TOOLTIP);
  await expect(page.getByRole("tooltip")).toBeVisible();

  await modal.getByRole("button", { name: "Close" }).click();
  await expect(modal).toHaveCount(0);
});

test("the last check shows while the next one goes on", async ({ page, workbench }) => {
  const server = await fakeUpdates(page, { ...UP_TO_DATE, isCheckDue: true });
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route("**/api/updates/check", async (route) => {
    await promise;
    await route.fallback();
  });
  server.found = { ...OUTDATED, checkedAt: new Date(2026, 0, 3, 9, 30).getTime() };
  await workbench.open();
  const { latestVersion, lastChecked, checkButton, updateButton } = await openUpdates(page, workbench);
  await expect(lastChecked).toHaveText(/Jan 2, 2026, 3:04\sPM$/);
  await expect(checkButton).toBeDisabled();
  await expect(updateButton).toBeDisabled();
  resolve();
  await expect(latestVersion).toHaveText("Latest version1.1");
  await expect(lastChecked).toHaveText(/Jan 3, 2026, 9:30\sAM$/);
  await expect(checkButton).toBeEnabled();
  await expect(updateButton).toBeEnabled();
});

test("within a day, only the button checks again", async ({ page, workbench }) => {
  const server = await fakeUpdates(page, UP_TO_DATE);
  await workbench.open();
  const { latestVersion, checkButton, updateButton, problem } = await openUpdates(page, workbench);
  await expect(checkButton).toBeEnabled();
  expect(server.checks).toBe(0);
  // There is nothing to install, which is not about the service.
  await expect(updateButton).toBeDisabled();
  await updateButton.hover();
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  await checkButton.click();
  await expect(problem).toHaveText("GitHub is down");
  await expect(latestVersion).toHaveText("Latest version1.0");

  server.found = OUTDATED;
  await checkButton.click();
  await expect(latestVersion).toHaveText("Latest version1.1");
  await expect(problem).toHaveCount(0);
  await expect(updateButton).toBeEnabled();
  expect(server.checks).toBe(2);
});

test("after an update, the page loads again", async ({ page, workbench }) => {
  const server = await fakeUpdates(page, OUTDATED);
  await workbench.open();
  const { modal, checkButton, updateButton } = await openUpdates(page, workbench);
  await updateButton.click();
  await expect(updateButton).toHaveAttribute("data-loading", "true");
  await expect(updateButton).toBeDisabled();
  await expect(checkButton).toBeDisabled();
  expect(server.installs).toBe(1);

  // It goes on without the modal, and while the server cannot be reached.
  await modal.getByRole("button", { name: "Close" }).click();
  await expect(modal).toHaveCount(0);
  const stop = (route: { abort: () => Promise<void> }) => route.abort();
  await page.route("**/api/updates", stop);
  await page.waitForRequest("**/api/updates");
  const loaded = page.waitForEvent("load");
  server.updates = { ...UP_TO_DATE, version: "1.1", latestVersion: "1.1" };
  await page.unroute("**/api/updates", stop);
  await loaded;
  await expect(page.getByRole("main")).toBeVisible();
});

test("an update that fails says why, also if another window started it", async ({ page, workbench }) => {
  const server = await fakeUpdates(page, { ...OUTDATED, isInstalling: true });
  await workbench.open();
  const { updateButton, problem } = await openUpdates(page, workbench);
  await expect(updateButton).toHaveAttribute("data-loading", "true");
  server.updates = { ...OUTDATED, installError: "The disk is full" };
  await expect(problem).toHaveText("The disk is full");
  await expect(updateButton).toBeEnabled();
  expect(server.installs).toBe(0);
});
