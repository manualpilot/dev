import type { Locator } from "@playwright/test";
import { expect, sideViewTitle, test, WORKSPACE } from "./fixtures.ts";

test.use({ hasAllIcons: false });

// `outward` is the direction that grows the panel when its edge is dragged: 1 is right or down.
const PANELS = [
  { name: "Left panel", size: 260, outward: 1, growKey: "ArrowRight" },
  { name: "Right panel", size: 300, outward: -1, growKey: "ArrowLeft" },
  { name: "Bottom panel", size: 220, outward: -1, growKey: "ArrowUp" },
] as const;

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
  await workbench.openRightPanel();
});

for (const { name, size, outward, growKey } of PANELS) {
  test.describe(name, () => {
    test("opens at its default size", async ({ workbench }) => {
      await expect.poll(() => workbench.size(name)).toBe(size);
    });

    test("hides and comes back at the same size", async ({ workbench }) => {
      await workbench.drag(name, outward * 40);
      await expect.poll(() => workbench.size(name)).toBe(size + 40);

      await workbench.closeButton(name).click();
      // Not toBeHidden, which passes for any panel of zero size: a role locator only finds what is in
      // the accessibility tree, so this also proves that the content cannot be tabbed to.
      await expect(workbench.panel(name)).toHaveCount(0);

      await workbench.openButton(name).click();
      await expect(workbench.panel(name)).toBeVisible();
      await expect.poll(() => workbench.size(name)).toBe(size + 40);
    });

    test("collapses when its edge is dragged shut", async ({ workbench }) => {
      await workbench.drag(name, -outward * (size - 20));
      await expect(workbench.panel(name)).toBeHidden();

      await workbench.openButton(name).click();
      await expect.poll(() => workbench.size(name)).toBe(size);
    });

    test("resizes with the arrow keys", async ({ page, workbench }) => {
      await workbench.handle(name).focus();
      await page.keyboard.press(growKey);
      await expect.poll(() => workbench.size(name)).toBe(size + 16);
      await page.keyboard.press(`Shift+${growKey}`);
      await expect.poll(() => workbench.size(name)).toBe(size + 16 + 64);
    });

    test("returns to its default size when its edge is double-clicked", async ({ workbench }) => {
      await workbench.drag(name, outward * 40);
      await expect.poll(() => workbench.size(name)).toBe(size + 40);

      await workbench.handle(name).dblclick();
      await expect.poll(() => workbench.size(name)).toBe(size);
    });
  });
}

for (const [name, otherName] of [
  ["Left panel", "Right panel"],
  ["Right panel", "Left panel"],
] as const) {
  test(`${name} shows the view whose icon is clicked`, async ({ workbench }) => {
    await workbench.bringOtherIcon(name);
    await expect(workbench.panel(name)).toContainText(sideViewTitle(otherName));
    const size = await workbench.size(name);

    await workbench.icon(name).click();
    await expect(workbench.panel(name)).toContainText(sideViewTitle(name));
    await expect(workbench.icon(otherName)).toHaveAttribute("aria-pressed", "false");
    await expect(workbench.icon(name)).toHaveAttribute("aria-pressed", "true");
    expect(await workbench.size(name)).toBe(size);

    // While the panel is closed, any icon opens it on that icon's view.
    await workbench.icon(name).click();
    await expect(workbench.panel(name)).toHaveCount(0);
    await expect(workbench.icon(name)).toHaveAttribute("aria-pressed", "false");
    await workbench.icon(otherName).click();
    await expect(workbench.panel(name)).toContainText(sideViewTitle(otherName));
  });
}

for (const { name, outward } of PANELS) {
  test(`${name} opens with the keyboard at the size that it had, also after a reload`, async ({
    page,
    workbench,
  }) => {
    const size = await workbench.size(name);
    await workbench.drag(name, outward * 40);
    await workbench.closeButton(name).click();
    await expect(workbench.panel(name)).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole("main")).toBeVisible();
    await expect(workbench.panel(name)).toHaveCount(0);
    await workbench.handle(name).press("Enter");
    await expect.poll(() => workbench.size(name)).toBe(size + 40);
  });
}

test("tabs in the bottom panel switch its view, which it keeps while closed and after a reload", async ({
  page,
  workbench,
}) => {
  await workbench.openTabs();
  const panel = workbench.panel("Bottom panel");
  await expect(workbench.bottomTab(1)).toHaveAttribute("aria-selected", "true");
  await expect(workbench.viewContent("Bottom panel", "Terminal 1")).toBeVisible();

  await workbench.bottomTab(2).click();
  await expect(workbench.bottomTab(1)).toHaveAttribute("aria-selected", "false");
  await expect(workbench.bottomTab(2)).toHaveAttribute("aria-selected", "true");
  await expect(workbench.viewContent("Bottom panel", "Terminal 2")).toBeVisible();
  await expect(workbench.mainTab(1)).toHaveAttribute("aria-selected", "true");

  // Clicking the active tab does nothing: only the close button closes the panel.
  await workbench.bottomTab(2).click();
  await expect(workbench.viewContent("Bottom panel", "Terminal 2")).toBeVisible();

  await workbench.closeButton("Bottom panel").click();
  await expect(panel).toHaveCount(0);
  await workbench.openButton("Bottom panel").click();
  await expect(workbench.viewContent("Bottom panel", "Terminal 2")).toBeVisible();

  await page.reload();
  await expect(workbench.viewContent("Bottom panel", "Terminal 2")).toBeVisible();
});

test("the layout survives a reload", async ({ page, workbench }) => {
  await workbench.drag("Left panel", 40);
  await expect.poll(() => workbench.size("Left panel")).toBe(300);
  await workbench.bringOtherIcon("Left panel");
  await workbench.closeButton("Bottom panel").click();
  await expect(workbench.panel("Bottom panel")).toBeHidden();

  await page.reload();
  await expect.poll(() => workbench.size("Left panel")).toBe(300);
  await expect(workbench.panel("Bottom panel")).toBeHidden();
  await expect(workbench.panel("Left panel")).toContainText("Port Forwarding");
});

test("the bars stay on the edges of the page at a fixed size with every panel closed", async ({
  page,
  workbench,
}) => {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const expectBarsOnEdges = async () => {
    expect(await workbench.bar("top").boundingBox()).toEqual({ x: 0, y: 0, width, height: 36 });
    expect(await workbench.bar("left").boundingBox()).toEqual({
      x: 0,
      y: 36,
      width: 36,
      height: height - 72,
    });
    expect(await workbench.bar("right").boundingBox()).toEqual({
      x: width - 36,
      y: 36,
      width: 36,
      height: height - 72,
    });
    expect(await workbench.bar("bottom").boundingBox()).toEqual({ x: 0, y: height - 36, width, height: 36 });
  };

  await expectBarsOnEdges();
  for (const { name } of PANELS) {
    await workbench.closeButton(name).click();
    await expect(workbench.panel(name)).toHaveCount(0);
  }
  await expectBarsOnEdges();
});

test("the bottom panel closes from its top right and reopens from the bottom right of the main section", async ({
  page,
  workbench,
}) => {
  const closeButton = workbench.closeButton("Bottom panel");
  const openButton = workbench.openButton("Bottom panel");
  // How far the button is from the given corner of the element around it.
  const inset = async (button: Locator, container: Locator, edge: "top" | "bottom") => {
    const [inner, outer] = [await button.boundingBox(), await container.boundingBox()];
    if (!inner || !outer) throw new Error("not visible");
    return {
      right: outer.x + outer.width - (inner.x + inner.width),
      [edge]: edge === "top" ? inner.y - outer.y : outer.y + outer.height - (inner.y + inner.height),
    };
  };

  await expect(openButton).toHaveCount(0);
  expect(await inset(closeButton, workbench.panel("Bottom panel"), "top")).toEqual({ right: 4, top: 4 });

  // With the keyboard, to check that the focus goes from each button to the other.
  await closeButton.press("Enter");
  await expect(closeButton).toHaveCount(0);
  await expect(openButton).toBeFocused();
  expect(await inset(openButton, page.getByRole("main"), "bottom")).toEqual({ right: 4, bottom: 4 });

  await openButton.press("Enter");
  await expect(openButton).toHaveCount(0);
  await expect(closeButton).toBeFocused();
});

test("the top bar only has the menus and the sessions, and the bottom bar is empty", async ({
  workbench,
}) => {
  await expect(workbench.bar("top").getByRole("menuitem")).toHaveText(["File", "Help"]);
  await expect(workbench.sessions()).toHaveText(["main"]);
  await expect(workbench.bar("top")).toHaveText("FileHelpmain");
  await expect(workbench.bar("bottom")).toBeEmpty();
});

for (const { name, items } of [
  { name: "File", items: ["Workspaces", "Close Workspace", "Preferences"] },
  { name: "Help", items: ["About", "Documentation", "Attributions"] },
] as const) {
  test(`the ${name} menu opens when clicked, and closes again`, async ({ page, workbench }) => {
    await expect(page.getByRole("menu")).toHaveCount(0);
    await workbench.menuButton(name).click();
    await expect(workbench.menuItems(name)).toHaveText([...items]);

    await workbench.menuButton(name).click();
    await expect(page.getByRole("menu")).toHaveCount(0);

    await workbench.menuButton(name).click();
    await page.getByRole("main").click();
    await expect(page.getByRole("menu")).toHaveCount(0);
  });
}

test("tabs in the main section switch its view, which it keeps after a reload", async ({
  page,
  workbench,
}) => {
  await workbench.openTabs();
  const first = workbench.viewContent("Main section", "file-1");
  const second = workbench.viewContent("Main section", "file-2");
  await expect(workbench.mainTab(1)).toHaveAttribute("aria-selected", "true");
  await expect(first).toBeVisible();

  await workbench.mainTab(2).click();
  await expect(second).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(workbench.mainTab(1)).toHaveAttribute("aria-selected", "false");
  await expect(workbench.mainTab(2)).toHaveAttribute("aria-selected", "true");

  await workbench.mainTab(2).click();
  await expect(second).toBeVisible();

  // The address is the same for every view.
  await expect(page).toHaveURL(WORKSPACE);
  await page.reload();
  await expect(workbench.mainTab(2)).toHaveAttribute("aria-selected", "true");
  await expect(second).toBeVisible();
});

test("the part of the page that has the focus is highlighted", async ({ page, workbench }) => {
  const parts = {
    main: page.getByRole("main"),
    left: workbench.panel("Left panel"),
    right: workbench.panel("Right panel"),
    bottom: workbench.panel("Bottom panel"),
  };
  const highlighted = async () => {
    const names: string[] = [];
    for (const [name, part] of Object.entries(parts)) {
      const content = await part.evaluate((element) => getComputedStyle(element, "::after").content);
      if (content !== "none") names.push(name);
    }
    return names;
  };

  await workbench.addTab("Main section", 1);
  await expect.poll(highlighted).toEqual(["main"]);
  await workbench.focusFirstTerminal();
  await expect.poll(highlighted).toEqual(["bottom"]);
  await parts.left.getByRole("treeitem").first().click();
  await expect.poll(highlighted).toEqual(["left"]);
  await parts.right.getByRole("textbox").first().click();
  await expect.poll(highlighted).toEqual(["right"]);

  await workbench.sessions().first().focus();
  await expect.poll(highlighted).toEqual([]);
});

test("the browser's own context menu does not show anywhere", async ({ page, workbench }) => {
  const isPrevented = (element: Element) =>
    !element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await workbench.addTab("Main section", 1);
  const elements = [
    page.getByRole("main"),
    workbench.mainTab(1),
    workbench.icon("Left panel"),
    workbench.sessions().first(),
    workbench.bar("bottom"),
    page.locator("html"),
  ];
  for (const element of elements) expect(await element.evaluate(isPrevented)).toBe(true);

  // Also in a modal, which is in another place in the page, and at the root path.
  await page.goto("/");
  const modal = page.getByRole("dialog");
  await modal.getByRole("button", { name: "New workspace" }).click();
  expect(await modal.getByLabel("Name").evaluate(isPrevented)).toBe(true);
});

test("a loader shows from before the scripts load until the workspace is there", async ({ page }) => {
  const loader = page.getByRole("status", { name: "Loading" });
  const scripts = Promise.withResolvers<void>();
  const documents = Promise.withResolvers<void>();
  await page.route("**/*.js", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  await page.routeWebSocket(/\/api\/documents/, async (socket) => {
    await documents.promise;
    socket.connectToServer();
  });

  await page.goto(WORKSPACE, { waitUntil: "commit" });
  await expect(loader).toBeVisible();
  const opened = page.waitForResponse(/\/open$/);
  scripts.resolve();
  await opened;
  await expect(loader).toBeVisible();
  documents.resolve();
  await expect(page.getByRole("main")).toBeVisible();
  await expect(loader).toHaveCount(0);
});

test("the loader goes away without a workspace too", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);
});
