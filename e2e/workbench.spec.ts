import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// `outward` is the direction that grows the panel when its edge is dragged: 1 is right or down.
const PANELS = [
  { name: "Left panel", size: 260, outward: 1, growKey: "ArrowRight" },
  { name: "Right panel", size: 300, outward: -1, growKey: "ArrowLeft" },
  { name: "Bottom panel", size: 220, outward: -1, growKey: "ArrowUp" },
] as const;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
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

for (const name of ["Left panel", "Right panel"] as const) {
  test(`${name} shows the view whose icon is clicked`, async ({ workbench }) => {
    const title = name.replace("panel", "view");
    await expect(workbench.panel(name)).toContainText(`${title} 1`);
    const size = await workbench.size(name);

    await workbench.icon(name, 2).click();
    await expect(workbench.panel(name)).toContainText(`${title} 2`);
    await expect(workbench.icon(name, 1)).toHaveAttribute("aria-pressed", "false");
    await expect(workbench.icon(name, 2)).toHaveAttribute("aria-pressed", "true");
    expect(await workbench.size(name)).toBe(size);

    // While the panel is closed, any icon opens it on that icon's view.
    await workbench.icon(name, 2).click();
    await expect(workbench.panel(name)).toHaveCount(0);
    await expect(workbench.icon(name, 2)).toHaveAttribute("aria-pressed", "false");
    await workbench.icon(name, 3).click();
    await expect(workbench.panel(name)).toContainText(`${title} 3`);
  });
}

test("tabs in the bottom panel switch its view, which it keeps while closed and after a reload", async ({
  page,
  workbench,
}) => {
  const panel = workbench.panel("Bottom panel");
  await expect(workbench.bottomTab(1)).toHaveAttribute("aria-selected", "true");
  await expect(panel).toContainText("Placeholder for bottom view 1");

  await workbench.bottomTab(2).click();
  await expect(workbench.bottomTab(1)).toHaveAttribute("aria-selected", "false");
  await expect(workbench.bottomTab(2)).toHaveAttribute("aria-selected", "true");
  await expect(panel).toContainText("Placeholder for bottom view 2");
  await expect(workbench.mainTab(1)).toHaveAttribute("aria-selected", "true");

  // Clicking the active tab does nothing: only the close button closes the panel.
  await workbench.bottomTab(2).click();
  await expect(panel).toContainText("Placeholder for bottom view 2");

  await workbench.closeButton("Bottom panel").click();
  await expect(panel).toHaveCount(0);
  await workbench.openButton("Bottom panel").click();
  await expect(panel).toContainText("Placeholder for bottom view 2");

  await page.reload();
  await expect(panel).toContainText("Placeholder for bottom view 2");
});

test("the layout survives a reload", async ({ page, workbench }) => {
  await workbench.drag("Left panel", 40);
  await expect.poll(() => workbench.size("Left panel")).toBe(300);
  await workbench.icon("Right panel", 2).click();
  await workbench.closeButton("Bottom panel").click();
  await expect(workbench.panel("Bottom panel")).toBeHidden();

  await page.reload();
  await expect.poll(() => workbench.size("Left panel")).toBe(300);
  await expect(workbench.panel("Bottom panel")).toBeHidden();
  await expect(workbench.panel("Right panel")).toContainText("Right view 2");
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

test("the top bar only has the menus, and the bottom bar is empty", async ({ workbench }) => {
  await expect(workbench.bar("top").getByRole("menuitem")).toHaveText(["File", "Help"]);
  await expect(workbench.bar("top")).toHaveText("FileHelp");
  await expect(workbench.bar("bottom")).toBeEmpty();
});

for (const { name, items } of [
  { name: "File", items: ["New Workspace", "New File", "Preferences"] },
  { name: "Help", items: ["About", "Licenses"] },
] as const) {
  test(`the ${name} menu opens when clicked, and closes again`, async ({ page, workbench }) => {
    await expect(page.getByRole("menu")).toHaveCount(0);
    await workbench.menuButton(name).click();
    await expect(workbench.menuItems(name)).toHaveText([...items]);

    await workbench.menuButton(name).click();
    await expect(page.getByRole("menu")).toHaveCount(0);

    await workbench.menuButton(name).click();
    await workbench.menuItems(name).last().click();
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
  const main = page.getByRole("main");
  await expect(workbench.mainTab(1)).toHaveAttribute("aria-selected", "true");
  await expect(main).toContainText("API online");

  await workbench.mainTab(2).click();
  await expect(main).toContainText("Placeholder for main view 2");
  await expect(main).not.toContainText("API online");
  await expect(workbench.mainTab(1)).toHaveAttribute("aria-selected", "false");
  await expect(workbench.mainTab(2)).toHaveAttribute("aria-selected", "true");

  await workbench.mainTab(2).click();
  await expect(main).toContainText("Placeholder for main view 2");

  // The address is the same for every view.
  await expect(page).toHaveURL("/");
  await page.reload();
  await expect(workbench.mainTab(2)).toHaveAttribute("aria-selected", "true");
  await expect(main).toContainText("Placeholder for main view 2");
});

test("a saved layout with a different number of panes falls back to the default", async ({
  page,
  workbench,
}) => {
  await page.evaluate(() => localStorage.setItem("develop:rows", JSON.stringify(["160px", "100%", "300px"])));
  await page.reload();
  await expect.poll(() => workbench.size("Bottom panel")).toBe(220);
});
