import type { Page } from "@playwright/test";
import { test as base, expect, Workbench } from "./fixtures.ts";

interface Viewer {
  page: Page;
  workbench: Workbench;
}

/** Another browser that has the same workspace open. It shares nothing with the first one but the server. */
const test = base.extend<{ other: Viewer }>({
  other: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    const workbench = new Workbench(page);
    await workbench.open();
    await use({ page, workbench });
    await context.close();
  },
});

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
});

function names(workbench: Workbench, side: "left" | "right") {
  return workbench.icons(side).evaluateAll((icons) => icons.map((icon) => icon.ariaLabel));
}

test("other browsers show changes to the icons and the side panels right away", async ({
  page,
  workbench,
  other,
}) => {
  await workbench.dragIcon(["left", 0], ["right", 1]);
  await page.mouse.up();
  await expect.poll(() => names(other.workbench, "left")).toEqual(["Left view 2", "Left view 3"]);
  await expect
    .poll(() => names(other.workbench, "right"))
    .toEqual(["Right view 1", "Left view 1", "Right view 2", "Right view 3"]);
  await expect(other.workbench.panel("Right panel")).toContainText("Placeholder for left view 1");
  await expect(other.workbench.panel("Left panel")).toContainText("Placeholder for left view 2");

  await other.workbench.icon("Left panel", 3).click();
  await expect(workbench.panel("Left panel")).toContainText("Placeholder for left view 3");
  await other.workbench.icon("Left panel", 3).click();
  await expect(workbench.panel("Left panel")).toHaveCount(0);
});

test("a panel that is resized or closed in one browser opens in another at the same size", async ({
  page,
  workbench,
  other,
}) => {
  const box = await workbench.handle("Left panel").boundingBox();
  if (!box) throw new Error("the edge is not visible");
  await page.mouse.move(box.x, 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, 300, { steps: 5 });
  // Already during the drag.
  await expect.poll(() => other.workbench.size("Left panel")).toBe(300);
  await page.mouse.up();

  await workbench.icon("Left panel", 1).click();
  await expect(other.workbench.panel("Left panel")).toHaveCount(0);
  await other.workbench.icon("Left panel", 1).click();
  await expect.poll(() => other.workbench.size("Left panel")).toBe(300);
  await expect.poll(() => workbench.size("Left panel")).toBe(300);
});

test("changes that two browsers make at the same time both stay", async ({ page, workbench, other }) => {
  // The other browser changes things while this one is in the middle of a drag.
  const box = await workbench.handle("Left panel").boundingBox();
  if (!box) throw new Error("the edge is not visible");
  await page.mouse.move(box.x, 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, 300, { steps: 5 });
  await other.workbench.icon("Right panel", 1).click();
  await expect(workbench.panel("Right panel")).toHaveCount(0);
  await page.mouse.move(box.x + 40, 300, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => other.workbench.size("Left panel")).toBe(300);
  await expect(other.workbench.panel("Right panel")).toHaveCount(0);
  await expect(workbench.panel("Right panel")).toHaveCount(0);

  await workbench.dragIcon(["left", 0], ["left", 2]);
  await other.workbench.dragIcon(["right", 2], ["right", 0]);
  await Promise.all([page.mouse.up(), other.page.mouse.up()]);
  for (const viewer of [workbench, other.workbench]) {
    await expect.poll(() => names(viewer, "left")).toEqual(["Left view 2", "Left view 3", "Left view 1"]);
    await expect.poll(() => names(viewer, "right")).toEqual(["Right view 3", "Right view 1", "Right view 2"]);
  }
});

test("panels from a larger window leave room for the main section in a smaller one", async ({
  page,
  workbench,
  other,
}) => {
  await page.setViewportSize({ width: 2400, height: 800 });
  await workbench.drag("Left panel", 700);
  await workbench.drag("Right panel", -700);
  await expect.poll(() => workbench.size("Right panel")).toBe(1000);
  await expect.poll(async () => (await other.page.getByRole("main").boundingBox())?.width).toBe(160);
  await page.setViewportSize({ width: 2400, height: 1600 });
  await workbench.drag("Bottom panel", -800);
  await expect.poll(async () => (await other.page.getByRole("main").boundingBox())?.height).toBe(80);
  // Fitting them in the small window does not change them in the large one.
  expect(await workbench.size("Left panel")).toBe(960);
  expect(await workbench.size("Right panel")).toBe(1000);
  expect(await workbench.size("Bottom panel")).toBe(1020);
});

test("other browsers show changes to the tabs and the bottom panel right away", async ({
  page,
  workbench,
  other,
}) => {
  await workbench.openTabs();
  const [main, bottom] = [other.workbench.tabs("Main section"), other.workbench.tabs("Bottom panel")];
  await expect(main).toHaveText(["Main view 1", "Main view 2", "Main view 3"]);
  await expect(bottom).toHaveText(["Bottom view 1", "Bottom view 2", "Bottom view 3"]);

  await workbench.dragTabOver("Main section", 1, 1);
  await page.mouse.up();
  await workbench.closeTabButton("Main section", 1).click();
  await expect(main).toHaveText(["Main view 3"]);
  await expect(bottom).toHaveText(["Bottom view 1", "Main view 2", "Bottom view 2", "Bottom view 3"]);
  await expect(bottom.nth(1)).toHaveAttribute("aria-selected", "true");

  await other.workbench.drag("Bottom panel", -40);
  await expect.poll(() => workbench.size("Bottom panel")).toBe(260);
  await other.workbench.closeButton("Bottom panel").click();
  await expect(workbench.panel("Bottom panel")).toHaveCount(0);
  await workbench.openButton("Bottom panel").click();
  await expect.poll(() => other.workbench.size("Bottom panel")).toBe(260);
});

test("a tab that is closed in one browser while it is dragged in another stays closed", async ({
  page,
  workbench,
  other,
}) => {
  await workbench.openTabs();
  await workbench.dragTab("Main section", 1, 2);
  await other.workbench.closeTabButton("Main section", 2).click();
  await expect(workbench.tabs("Main section")).toHaveCount(2);
  await page.mouse.up();
  await other.workbench.newTabButton("Bottom panel").click();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(4);
  await expect(workbench.tabs("Main section")).toHaveText(["Main view 1", "Main view 3"]);
});

test("the layout is not in the browser", async ({ page, workbench }) => {
  await workbench.openTabs();
  await workbench.drag("Bottom panel", -40);
  await workbench.icon("Left panel", 2).click();
  await workbench.drag("Right panel", -40);
  await workbench.dragIcon(["left", 0], ["right", 0]);
  await page.mouse.up();
  await expect.poll(() => names(workbench, "right")).toHaveLength(4);
  // Only which session it shows.
  const keys = await page.evaluate(() =>
    [localStorage, sessionStorage].map((storage) => Object.keys(storage)),
  );
  expect(keys).toEqual([["develop:session:e2e"], ["develop:session:e2e"]]);
});
