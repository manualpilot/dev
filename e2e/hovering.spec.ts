import type { Locator } from "@playwright/test";
import { expect, SHELL, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";
const BOTTOM = "Bottom panel";

test.beforeEach(({ workbench }) => workbench.open());

/** Where a hovering tab is in the room that it has, in whole pixels. */
async function boxOf(workbench: Workbench, title: string) {
  const room = await workbench.room();
  const box = await workbench.hovering(title).window.boundingBox();
  if (!box) throw new Error(`${title} does not hover`);
  const { x, y, width, height } = box;
  return [x - room.x, y - room.y, width, height].map(Math.round);
}

/** Opens a file in the main section, and has it hover there. */
async function hoverFile(workbench: Workbench, name: string, x: number, y: number) {
  await workbench.addFile(name);
  await workbench.hoverTab(MAIN, (await workbench.tabs(MAIN).count()) - 1, x, y);
  await expect(workbench.hovering(name).window).toBeVisible();
}

test("a tab that is not dropped on a list hovers there, also after a reload", async ({ page, workbench }) => {
  await workbench.addFile("one.txt");
  await hoverFile(workbench, "two.txt", 400, 200);
  const { window, title, input, buttons } = workbench.hovering("two.txt");
  const room = await workbench.room();
  const expectHovering = async () => {
    await expect(workbench.tabs(MAIN)).toHaveText(["one.txt"]);
    await expect(workbench.viewContent(MAIN, "one.txt")).toBeVisible();
    await expect(window).toBeVisible();
    await expect(title).toHaveText("two.txt");
    await expect(workbench.hoveringItems()).toHaveText(["two.txt"]);
    await expect(workbench.hoveringItems()).toHaveAttribute("aria-pressed", "true");
    await expect(workbench.hoveringItems().locator("svg")).toHaveCount(1);
    expect(await boxOf(workbench, "two.txt")).toEqual([400 - room.x, 200 - room.y, 640, 400]);
  };
  await expectHovering();
  await expect(input).toBeFocused();
  expect(await buttons.evaluateAll((all) => all.map((button) => button.ariaLabel))).toEqual([
    "Pop out",
    "Maximize",
    "Minimize",
    "Close two.txt",
  ]);
  await page.reload();
  await expectHovering();
});

test("hovering tabs stay between the bars on the edges of the page", async ({ page, workbench }) => {
  const room = await workbench.room();
  const size = page.viewportSize();
  expect(room).toEqual({ x: 36, y: 36, width: (size?.width ?? 0) - 72, height: (size?.height ?? 0) - 72 });
  // On the bar at the bottom, and then on the one at the top.
  await hoverFile(workbench, "a.txt", 1200, 700);
  expect(await boxOf(workbench, "a.txt")).toEqual([room.width - 640, room.height - 400, 640, 400]);
  await hoverFile(workbench, "b.txt", 500, -5);
  expect((await boxOf(workbench, "b.txt"))[1]).toBe(0);

  await page.mouse.move(700, 50);
  await page.mouse.down();
  await page.mouse.move(700, 715, { steps: 5 });
  expect((await boxOf(workbench, "b.txt"))[1]).toBe(room.height - 400);
  await page.mouse.move(1275, 300, { steps: 5 });
  expect((await boxOf(workbench, "b.txt"))[0]).toBe(room.width - 640);
  await page.mouse.move(700, 300, { steps: 5 });
  await page.mouse.up();

  // They also do in a window that gets smaller, and are where they were when it is large again.
  const before = await boxOf(workbench, "a.txt");
  await page.setViewportSize({ width: 600, height: 400 });
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual([0, 0, 528, 328]);
  await page.setViewportSize(size ?? { width: 0, height: 0 });
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual(before);
});

test("the title moves a hovering tab, which survives a reload", async ({ page, workbench }) => {
  await hoverFile(workbench, "a.txt", 400, 200);
  const [x = 0, y = 0] = await boxOf(workbench, "a.txt");
  await page.mouse.move(600, 215);
  await page.mouse.down();
  await page.mouse.move(530, 265, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual([x - 70, y + 50, 640, 400]);
  await expect(workbench.hovering("a.txt").input).toBeFocused();
  await page.reload();
  await expect(workbench.hovering("a.txt").window).toBeVisible();
  expect(await boxOf(workbench, "a.txt")).toEqual([x - 70, y + 50, 640, 400]);
});

test("the edges and corners resize a hovering tab, up to the bars", async ({ page, workbench }) => {
  const room = await workbench.room();
  await hoverFile(workbench, "a.txt", 400, 200);
  const drag = async (edge: string, byX: number, byY: number) => {
    const box = await workbench.hovering("a.txt").edge(edge).boundingBox();
    if (!box) throw new Error("the edge is not there");
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + byX, y + byY, { steps: 5 });
    await page.mouse.up();
  };
  const [x = 0, y = 0] = await boxOf(workbench, "a.txt");
  await drag("e", 50, 30);
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual([x, y, 690, 400]);
  await drag("s", 50, 30);
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual([x, y, 690, 430]);
  await drag("nw", -40, -20);
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual([x - 40, y - 20, 730, 450]);
  await drag("sw", 2000, -2000);
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual([x + 450, y - 20, 240, 120]);
  await drag("se", 2000, 2000);
  await expect
    .poll(() => boxOf(workbench, "a.txt"))
    .toEqual([x + 450, y - 20, room.width - x - 450, room.height - y + 20]);
  await page.reload();
  await expect(workbench.hovering("a.txt").window).toBeVisible();
  expect((await boxOf(workbench, "a.txt"))[0]).toBe(x + 450);
});

test("a hovering tab fills the room when it is maximized, and goes back to its size", async ({
  page,
  workbench,
}) => {
  const room = await workbench.room();
  await hoverFile(workbench, "a.txt", 400, 200);
  const before = await boxOf(workbench, "a.txt");
  const { maximizeButton, restoreButton, minimizeButton, window, edge } = workbench.hovering("a.txt");
  await maximizeButton.click();
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual([0, 0, room.width, room.height]);
  await expect(edge("e")).toHaveCount(0);

  // It is still that after it was minimized.
  await minimizeButton.click();
  await expect(window).toHaveCount(0);
  await page.reload();
  await workbench.hoveringItems().click();
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual([0, 0, room.width, room.height]);
  await restoreButton.click();
  await expect.poll(() => boxOf(workbench, "a.txt")).toEqual(before);
});

test("a minimized tab only has its icon in the bottom bar, which toggles it", async ({ page, workbench }) => {
  await hoverFile(workbench, "a.txt", 400, 200);
  const { window, minimizeButton, input } = workbench.hovering("a.txt");
  const item = workbench.hoveringItems();
  await minimizeButton.click();
  await expect(window).toHaveCount(0);
  await expect(item).toHaveText(["a.txt"]);
  await expect(item).toHaveAttribute("aria-pressed", "false");
  await expect(item).toBeFocused();
  await page.reload();
  await expect(item).toHaveAttribute("aria-pressed", "false");
  await expect(window).toHaveCount(0);

  await item.click();
  await expect(input).toBeFocused();
  await item.click();
  await expect(window).toHaveCount(0);
});

test("the hovering tab that is used is in front, and the icon of one behind another brings it there", async ({
  page,
  workbench,
}) => {
  await hoverFile(workbench, "a.txt", 400, 150);
  await hoverFile(workbench, "b.txt", 500, 250);
  const [a, b] = [workbench.hovering("a.txt"), workbench.hovering("b.txt")];
  const items = workbench.hoveringItems();
  /** The title of the one that shows where both are. */
  const front = () =>
    page.evaluate(() =>
      document.elementFromPoint(800, 400)?.closest(".hovering-tab")?.getAttribute("aria-label"),
    );
  expect(await front()).toBe("b.txt");
  await a.title.click();
  await expect.poll(front).toBe("a.txt");
  await expect(a.input).toBeFocused();

  await items.nth(1).click();
  await expect.poll(front).toBe("b.txt");
  await expect(b.input).toBeFocused();
  await items.nth(1).click();
  await expect(b.window).toHaveCount(0);
  await expect.poll(front).toBe("a.txt");

  // One that is next to the others is not behind them.
  await items.nth(1).click();
  await b.maximizeButton.click();
  await items.nth(0).click();
  await expect.poll(front).toBe("a.txt");
  await items.nth(0).click();
  await expect(a.window).toHaveCount(0);
});

test("the icons of hovering tabs without the focus are dim", async ({ workbench }) => {
  await workbench.addFile("one.txt");
  await hoverFile(workbench, "a.txt", 400, 150);
  await hoverFile(workbench, "b.txt", 500, 250);
  const items = workbench.hoveringItems();
  /** The names of those that are not. */
  const expectBright = async (...names: string[]) => {
    await expect
      .poll(() =>
        items.evaluateAll((all) =>
          all.filter((item) => getComputedStyle(item).opacity === "1").map((item) => item.textContent),
        ),
      )
      .toEqual(names);
  };
  await expectBright("b.txt");
  await workbench.hovering("a.txt").title.click();
  await expectBright("a.txt");
  await workbench.viewInput(MAIN, "one.txt").focus();
  await expectBright();

  await items.nth(1).click();
  await expectBright("b.txt");
  await items.nth(1).click();
  await expectBright();
  await items.nth(1).click();
  await expectBright("b.txt");
  await workbench.hovering("b.txt").closeButton.click();
  await expect(items).toHaveText(["a.txt"]);
  await expect(workbench.hovering("a.txt").input).toBeFocused();
  await expectBright("a.txt");
});

test("the title takes a hovering tab to a row of tabs, or to a bar on a side", async ({
  page,
  workbench,
}) => {
  await workbench.addFile("one.txt");
  await hoverFile(workbench, "two.txt", 500, 200);
  const tab = await workbench.tabs(MAIN).boundingBox();
  if (!tab) throw new Error("the tab is not visible");
  await page.mouse.move(700, 215);
  await page.mouse.down();
  await page.mouse.move(tab.x + 10, tab.y + 15, { steps: 5 });
  // The row makes room for it.
  await expect.poll(async () => (await workbench.tabs(MAIN).boundingBox())?.x).toBe(tab.x + 100);
  await page.mouse.up();
  await expect(workbench.tabs(MAIN)).toHaveText(["two.txt", "one.txt"]);
  await expect(workbench.viewInput(MAIN, "two.txt")).toBeFocused();
  await expect(workbench.hovering("two.txt").window).toHaveCount(0);
  await expect(workbench.bar("bottom")).toBeEmpty();

  await workbench.hoverTab(MAIN, 0, 500, 200);
  await page.mouse.move(700, 215);
  await page.mouse.down();
  await page.mouse.move(10, 300, { steps: 5 });
  await page.mouse.up();
  await expect(workbench.sideInput("Left panel", "two.txt")).toBeFocused();
  await expect(workbench.hovering("two.txt").window).toHaveCount(0);

  // From there it can hover too.
  const icon = await workbench.icons("left").last().boundingBox();
  if (!icon) throw new Error("the icon is not visible");
  await page.mouse.move(icon.x + 10, icon.y + 10);
  await page.mouse.down();
  await page.mouse.move(500, 300, { steps: 5 });
  await page.mouse.up();
  await expect(workbench.hovering("two.txt").input).toBeFocused();
});

test("the icons in the bottom bar can be dragged into another order, to a row, and onto the page", async ({
  page,
  workbench,
}) => {
  await hoverFile(workbench, "a.txt", 400, 150);
  await hoverFile(workbench, "b.txt", 500, 250);
  const items = workbench.hoveringItems();
  const drag = async (index: number, x: number, y: number) => {
    const box = await items.nth(index).boundingBox();
    if (!box) throw new Error("the icon is not visible");
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 5 });
    await page.mouse.up();
  };
  const first = await items.nth(0).boundingBox();
  if (!first) throw new Error("the icon is not visible");
  await drag(1, first.x + 5, first.y + 10);
  await expect(items).toHaveText(["b.txt", "a.txt"]);

  await workbench.hovering("a.txt").minimizeButton.click();
  await drag(1, 300, 200);
  await expect(workbench.hovering("a.txt").input).toBeFocused();
  const room = await workbench.room();
  // There is some space around the icon.
  expect((await boxOf(workbench, "a.txt")).slice(0, 2)).toEqual([288 - room.x, 190 - room.y]);

  await drag(0, 700, 54);
  await expect(workbench.tabs(MAIN)).toHaveText(["b.txt"]);
  await expect(items).toHaveText(["a.txt"]);
});

test("a tab does not land on a row that is below a hovering one", async ({ workbench }) => {
  await workbench.addFile("one.txt");
  await hoverFile(workbench, "two.txt", 500, 250);
  await workbench.focusFirstTerminal();
  const row = await workbench.newTabButton(BOTTOM).boundingBox();
  const window = await workbench.hovering("two.txt").window.boundingBox();
  if (!row || !window) throw new Error("the page does not show");
  await workbench.hoverTab(MAIN, 0, window.x + 100, row.y);
  await expect(workbench.hovering("one.txt").window).toBeVisible();
  await expect(workbench.tabs(BOTTOM)).toHaveText([SHELL]);
});

test("closing a hovering tab asks the same as for any other", async ({ page, workbench }) => {
  const name = await workbench.addBuffer();
  await page.keyboard.type("text");
  await workbench.hoverTab(MAIN, 0, 400, 200);
  await expect(workbench.bar("bottom").getByRole("img", { name: "Not saved" })).toHaveCount(1);
  await workbench.hovering(name).closeButton.click();
  const modal = workbench.closeTabModal(name);
  await expect(modal).toContainText("This buffer is not saved");
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toHaveCount(0);

  // It goes on hovering as a file.
  await workbench.hovering(name).title.click();
  await page.keyboard.press("Control+s");
  const { pathInput } = workbench.saveBuffer();
  await pathInput.fill("kept.txt");
  await pathInput.press("Enter");
  await expect(workbench.hovering("kept.txt").input).toBeFocused();
  await expect(workbench.hoveringItems()).toHaveText(["kept.txt"]);

  await workbench.hovering("kept.txt").closeButton.click();
  await expect(workbench.bar("bottom")).toBeEmpty();
  await expect(workbench.hovering("kept.txt").window).toHaveCount(0);
  await expect(workbench.newTabButton(MAIN)).toBeFocused();
});

test("a hovering terminal keeps what it shows, and goes away when its shell ends", async ({
  page,
  workbench,
}) => {
  await workbench.focusFirstTerminal();
  await page.keyboard.type("sleep 100\n");
  await expect(workbench.tabs(BOTTOM)).toHaveText(["sleep"]);
  await workbench.hoverTab(BOTTOM, 0, 400, 150);
  await expect(workbench.hoveringItems()).toHaveText(["sleep"]);
  await expect(workbench.terminalStatus()).toBeVisible();
  await workbench.hovering("sleep").closeButton.click();
  const modal = workbench.closeTabModal("sleep");
  await expect(modal).toContainText("sleep is running");
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toHaveCount(0);

  await workbench.hovering("sleep").title.click();
  await page.keyboard.press("Control+c");
  await expect(workbench.hoveringItems()).toHaveText([SHELL]);
  await page.keyboard.type("exit\n");
  await expect(workbench.bar("bottom")).toBeEmpty();
});

test("the context menu of an icon in the bottom bar renames the tab, and closes it", async ({
  page,
  workbench,
}) => {
  await workbench.hoverTab(BOTTOM, 0, 400, 150);
  const items = workbench.hoveringItems();
  await expect(items).toHaveText([SHELL]);
  await items.click({ button: "right" });
  const menu = page.getByRole("menu", { name: `Tab ${SHELL}` }).getByRole("menuitem");
  await expect(menu).toHaveText(["Rename", "Close"]);
  await menu.nth(0).click();
  await expect(workbench.iconNameInput()).toBeFocused();
  await page.keyboard.type("server");
  await page.keyboard.press("Enter");
  await expect(items).toHaveText(["server"]);
  await expect(workbench.hovering("server").input).toBeFocused();

  await items.click({ button: "right" });
  await page.getByRole("menu", { name: "Tab server" }).getByRole("menuitem", { name: "Close" }).click();
  await expect(workbench.bar("bottom")).toBeEmpty();
});

test("a file that hovers comes to the front when it is opened, and does not move", async ({ workbench }) => {
  await hoverFile(workbench, "a.txt", 400, 200);
  await workbench.hovering("a.txt").minimizeButton.click();
  await workbench.panel("Left panel").getByRole("treeitem", { name: "a.txt" }).click();
  await expect(workbench.hovering("a.txt").window).toBeVisible();
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
});

test("another browser shows the same hovering tabs", async ({ browser, baseURL, workbench }) => {
  await hoverFile(workbench, "a.txt", 400, 200);
  const context = await browser.newContext({ baseURL });
  const other = new Workbench(await context.newPage());
  await other.open();
  await expect(other.hovering("a.txt").window).toBeVisible();
  expect(await boxOf(other, "a.txt")).toEqual(await boxOf(workbench, "a.txt"));
  await other.hovering("a.txt").minimizeButton.click();
  await expect(workbench.hovering("a.txt").window).toHaveCount(0);
  await context.close();
});

test.describe("the window of a hovering tab", () => {
  const popOut = async (workbench: Workbench, title: string) => {
    const opened = workbench.page.waitForEvent("popup");
    await workbench.hovering(title).popOutButton.click();
    const window = await opened;
    await expect(workbench.hovering(title).window).toHaveCount(0);
    return window;
  };

  test("only has its view, and the tab hovers again once it closes", async ({ page, workbench }) => {
    await workbench.hoverTab(BOTTOM, 0, 400, 150);
    const before = await boxOf(workbench, SHELL);
    const window = await popOut(workbench, SHELL);
    const input = window.getByRole("textbox", { name: SHELL });
    await expect(input).toBeFocused();
    await expect(window).toHaveTitle(`${SHELL} - e2e`);
    await expect(window.getByRole("banner")).toHaveCount(0);
    await expect(workbench.hoveringItems()).toHaveText([SHELL]);
    // It is not another window that has the session open.
    expect(await workbench.sessionCounts()).toEqual([""]);

    // The icon goes to the window that is there.
    await workbench.hoveringItems().click();
    await page.waitForTimeout(300);
    expect(page.context().pages()).toHaveLength(2);
    await expect(input).toBeVisible();

    // The page knows of it after a reload, and so does the window.
    await page.reload();
    await expect(workbench.hoveringItems()).toHaveText([SHELL]);
    await page.waitForTimeout(300);
    await expect(workbench.hovering(SHELL).window).toHaveCount(0);
    await window.reload();
    await expect(input).toBeVisible();
    await expect(workbench.hovering(SHELL).window).toHaveCount(0);

    await window.close();
    await expect(workbench.hovering(SHELL).window).toBeVisible();
    expect(await boxOf(workbench, SHELL)).toEqual(before);
  });

  /** Presses the mouse on something, and lets go of it to the left of the browser. */
  const dropOutside = async ({ page }: Workbench, from: Locator) => {
    const box = await from.boundingBox();
    if (!box) throw new Error("what is dragged is not visible");
    const opened = page.waitForEvent("popup");
    await page.mouse.move(box.x + 20, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(-200, 300, { steps: 5 });
    await page.mouse.up();
    return opened;
  };

  test("opens when a tab is dropped outside of the browser", async ({ page, workbench }) => {
    await workbench.addFile("one.txt");
    await workbench.addFile("two.txt");
    // It does not hover in the meantime.
    await page.evaluate(() => {
      new MutationObserver(() => {
        if (document.querySelector(".hovering-tab")) document.body.dataset.hovered = "";
      }).observe(document.body, { childList: true, subtree: true });
    });
    const window = await dropOutside(workbench, workbench.tabs(MAIN).nth(1));
    await expect(window.getByRole("textbox", { name: "two.txt" })).toBeFocused();
    expect(window.viewportSize()).toEqual({ width: 640, height: 400 });
    await expect(workbench.tabs(MAIN)).toHaveText(["one.txt"]);
    await expect(workbench.hoveringItems()).toHaveText(["two.txt"]);
    await expect(page.locator("body")).not.toHaveAttribute("data-hovered");

    await window.close();
    await expect(workbench.hovering("two.txt").window).toBeVisible();
    expect((await boxOf(workbench, "two.txt")).slice(2)).toEqual([640, 400]);
  });

  test("opens when a hovering tab or its icon is dropped outside of the browser", async ({ workbench }) => {
    await hoverFile(workbench, "a.txt", 400, 150);
    const before = await boxOf(workbench, "a.txt");
    for (const from of [workbench.hovering("a.txt").title, workbench.hoveringItems()]) {
      const window = await dropOutside(workbench, from);
      await expect(window.getByRole("textbox", { name: "a.txt" })).toBeFocused();
      await expect(workbench.hovering("a.txt").window).toHaveCount(0);
      await window.close();
      await expect(workbench.hovering("a.txt").window).toBeVisible();
      expect(await boxOf(workbench, "a.txt")).toEqual(before);
    }
  });

  test("leaves the tab hovering if it is closed before it has loaded", async ({ context, workbench }) => {
    await workbench.addFile("a.txt");
    await context.route(/[?&]tab=/, () => {});
    const window = await dropOutside(workbench, workbench.tabs(MAIN));
    await expect(workbench.hoveringItems()).toHaveText(["a.txt"]);
    await expect(workbench.hovering("a.txt").window).toHaveCount(0);
    await window.close();
    await expect(workbench.hovering("a.txt").window).toBeVisible();
  });

  test("does not open for a drop on what the browser has around the page, or if it blocks that", async ({
    page,
    workbench,
  }) => {
    await workbench.addFile("a.txt");
    await workbench.addFile("b.txt");
    // As with a toolbar of 80 pixels.
    await page.evaluate(() => {
      const { screenY, outerHeight } = window;
      Object.defineProperty(window, "screenY", { value: screenY - 80 });
      Object.defineProperty(window, "outerHeight", { value: outerHeight + 80 });
    });
    await workbench.hoverTab(MAIN, 1, 500, -50);
    await expect(workbench.hovering("b.txt").input).toBeFocused();
    expect((await boxOf(workbench, "b.txt"))[1]).toBe(0);
    await workbench.hovering("b.txt").minimizeButton.click();

    await page.evaluate(() => Object.assign(window, { open: () => null }));
    await workbench.hoverTab(MAIN, 0, -300, 200);
    await expect(workbench.hovering("a.txt").input).toBeFocused();
    expect((await boxOf(workbench, "a.txt"))[0]).toBe(0);
    expect(page.context().pages()).toHaveLength(1);
  });

  test("is only for tabs", async ({ page, workbench }) => {
    await workbench.dragIcon(["left", 0], ["left", 0], { x: -300, y: 0 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(page.context().pages()).toHaveLength(1);
    await expect(workbench.icon("Left panel")).toBeVisible();
    await expect(workbench.bar("bottom")).toBeEmpty();
  });

  test("closes with the tab, or with the shell in it", async ({ workbench }) => {
    await workbench.addTerminal();
    await workbench.hoverTab(BOTTOM, 1, 400, 150);
    const first = await popOut(workbench, SHELL);
    await expect(first.getByRole("textbox", { name: SHELL })).toBeFocused();
    // Nothing gets what is typed before that.
    await expect(first.locator(".terminal-screen.has-size")).toBeVisible();
    const firstClosed = first.waitForEvent("close");
    await first.keyboard.type("exit\n");
    await firstClosed;
    await expect(workbench.bar("bottom")).toBeEmpty();

    await workbench.hoverTab(BOTTOM, 0, 400, 150);
    const second = await popOut(workbench, SHELL);
    const secondClosed = second.waitForEvent("close");
    await workbench.hoveringItems().click({ button: "right" });
    await workbench.page.getByRole("menuitem", { name: "Close" }).click();
    await secondClosed;
    await expect(workbench.bar("bottom")).toBeEmpty();
  });

  test("closes when the tab goes back to the page", async ({ page, workbench }) => {
    await hoverFile(workbench, "a.txt", 400, 150);
    const drag = async (x: number, y: number) => {
      const box = await workbench.hoveringItems().boundingBox();
      if (!box) throw new Error("the icon is not visible");
      await page.mouse.move(box.x + 10, box.y + 10);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 5 });
      await page.mouse.up();
    };
    const first = await popOut(workbench, "a.txt");
    const firstClosed = first.waitForEvent("close");
    await drag(400, 300);
    await firstClosed;
    await expect(workbench.hovering("a.txt").window).toBeVisible();

    const second = await popOut(workbench, "a.txt");
    const secondClosed = second.waitForEvent("close");
    await drag(600, 54);
    await secondClosed;
    await expect(workbench.tabs(MAIN)).toHaveText(["a.txt"]);
  });

  test("goes on with a buffer once that is a file", async ({ workbench }) => {
    const name = await workbench.addBuffer();
    await workbench.hoverTab(MAIN, 0, 400, 150);
    const window = await popOut(workbench, name);
    await expect(window.getByRole("textbox", { name })).toBeFocused();
    await window.keyboard.type("text");
    await window.keyboard.press("Control+s");
    const path = window.getByRole("combobox", { name: "Path" });
    await path.fill("kept.txt");
    await path.press("Enter");
    await expect(window).toHaveTitle("kept.txt - e2e");
    await expect(window.getByRole("textbox", { name: "kept.txt" })).toBeFocused();
    await expect(workbench.hoveringItems()).toHaveText(["kept.txt"]);
    await expect(workbench.hovering("kept.txt").window).toHaveCount(0);
  });

  test("closes with its session", async ({ workbench }) => {
    await workbench.hoverTab(BOTTOM, 0, 400, 150);
    const window = await popOut(workbench, SHELL);
    await workbench.addSession("other");
    await expect(workbench.bar("bottom")).toBeEmpty();
    const closed = window.waitForEvent("close");
    const { close } = await workbench.openSessionMenu(0);
    await close.click();
    await closed;
    await expect(workbench.sessions()).toHaveText(["other"]);
  });
});
