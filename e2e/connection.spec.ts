import type { Page } from "@playwright/test";
import { controlConnection, expect, test } from "./fixtures.ts";

function warning(page: Page) {
  return page.getByRole("dialog", { name: "Disconnected" });
}

/** What is on top in the middle of an element, which is what a click there would go to. */
function isCovered(page: Page, selector: string) {
  return page.locator(selector).evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return !element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
}

test("the page is blurred with a warning for as long as the server cannot be reached", async ({
  page,
  workbench,
}) => {
  const connection = await controlConnection(page);
  await workbench.open();
  await workbench.newTabButton("Main section").focus();
  await expect(warning(page)).toHaveCount(0);

  connection.lose();
  await expect(warning(page)).toBeVisible();
  await expect(warning(page)).toBeFocused();
  await expect(page.locator(".mantine-Modal-overlay")).toHaveCSS("backdrop-filter", /blur/);
  for (const part of [".workbench-header", "main", ".workbench-footer"])
    expect(await isCovered(page, part)).toBe(true);
  // It cannot be closed.
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  // Longer than it takes to fade out.
  await page.waitForTimeout(500);
  await expect(warning(page)).toBeVisible();

  connection.restore();
  await expect(warning(page)).toHaveCount(0);
  await expect(workbench.newTabButton("Main section")).toBeFocused();
  await workbench.addTab("Main section", 1);
  await expect(workbench.tabs("Main section")).toHaveCount(1);
});

test("a change from just before the warning reaches the server later", async ({ page, workbench }) => {
  const connection = await controlConnection(page);
  await workbench.open();
  connection.lose();
  await workbench.newTabButton("Bottom panel").click();
  await expect(warning(page)).toBeVisible();
  connection.restore();
  await expect(warning(page)).toHaveCount(0);
  await page.reload();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(1);
});

test("a short interruption does not show", async ({ page, workbench }) => {
  const connection = await controlConnection(page);
  await workbench.open();
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('[role="dialog"]')) document.title = "warned";
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  const reconnected = page.waitForEvent("websocket");
  connection.interrupt();
  await reconnected;
  await page.waitForTimeout(1500);
  await expect(page).toHaveTitle("e2e - Manualpilot Develop");
});

test("the warning goes over a modal, which is still there after it", async ({ page, workbench }) => {
  const connection = await controlConnection(page);
  await workbench.open();
  await workbench.openManager();
  const manager = page.getByRole("dialog", { name: "Workspaces" });
  await expect(manager).toBeVisible();

  connection.lose();
  await expect(warning(page)).toBeVisible();
  expect(await isCovered(page, ".workspace-manager")).toBe(true);
  await page.keyboard.press("Escape");

  connection.restore();
  await expect(warning(page)).toHaveCount(0);
  await expect(manager).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(manager).toHaveCount(0);
});

test("the page without a workspace shows the warning too", async ({ page }) => {
  const connection = await controlConnection(page);
  // The page has to be connected before that can be lost.
  const synced = page.waitForEvent("websocket").then((socket) => socket.waitForEvent("framereceived"));
  await page.goto("/");
  await synced;
  await expect(page.getByRole("dialog", { name: "Workspaces" })).toBeVisible();
  connection.lose();
  await expect(warning(page)).toBeVisible();
  connection.restore();
  await expect(warning(page)).toHaveCount(0);
});
