import { expect, test } from "./fixtures.ts";

const AREAS = [
  { area: "Main section", title: "Main view" },
  { area: "Bottom panel", title: "Bottom view" },
] as const;

for (const { area, title } of AREAS) {
  test.describe(area, () => {
    const titles = (...views: number[]) => views.map((view) => `${title} ${view}`);

    test.beforeEach(async ({ page }) => {
      await page.goto("/");
    });

    test("the plus button opens a new tab at the end, which survives a reload", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      await workbench.newTabButton(area).click();
      await expect(tabs).toHaveText(titles(1, 2, 3, 4));
      await expect(tabs.nth(3)).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText(`Placeholder for ${title.toLowerCase()} 4`)).toBeVisible();

      await page.reload();
      await expect(tabs).toHaveText(titles(1, 2, 3, 4));
      await expect(tabs.nth(3)).toHaveAttribute("aria-selected", "true");
    });

    test("closing an inactive tab leaves the active one as it is", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      await workbench.closeTabButton(area, 2).click();
      await expect(tabs).toHaveText(titles(1, 3));
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
      await expect(tabs.nth(0)).toBeFocused();

      await page.reload();
      await expect(tabs).toHaveText(titles(1, 3));

      // The view that was closed is the first one a new tab brings back.
      await workbench.newTabButton(area).click();
      await expect(tabs).toHaveText(titles(1, 3, 2));
      await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
    });

    test("closing the active tab moves to the next one, or else the one before", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      await tabs.nth(1).click();
      // With the keyboard, to check that the focus goes on to the tab that takes over.
      await page.keyboard.press("Tab");
      await expect(workbench.closeTabButton(area, 2)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(tabs).toHaveText(titles(1, 3));
      await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
      await expect(tabs.nth(1)).toBeFocused();
      await expect(page.getByText(`Placeholder for ${title.toLowerCase()} 3`)).toBeVisible();

      await workbench.closeTabButton(area, 3).click();
      await expect(tabs).toHaveText(titles(1));
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    });

    test("closing the last tab leaves the area empty until a new one opens", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      for (const view of [3, 2, 1]) await workbench.closeTabButton(area, view).click();
      await expect(tabs).toHaveCount(0);
      await expect(workbench.view(area)).toBeEmpty();
      await expect(workbench.newTabButton(area)).toBeFocused();

      await page.reload();
      await expect(workbench.newTabButton(area)).toBeVisible();
      await expect(tabs).toHaveCount(0);
      await expect(workbench.view(area)).toBeEmpty();

      await workbench.newTabButton(area).click();
      await expect(tabs).toHaveText(titles(1));
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
      await expect(workbench.view(area)).not.toBeEmpty();
    });

    test("a tab from the other area can be dropped in an empty one", async ({ page, workbench }) => {
      const other = area === "Main section" ? "Bottom panel" : "Main section";
      for (const view of [3, 2, 1]) await workbench.closeTabButton(area, view).click();
      await expect(workbench.tabs(area)).toHaveCount(0);

      const dragged = workbench.tabs(other).nth(1);
      const name = await dragged.innerText();
      const start = await dragged.boundingBox();
      const end = await workbench.view(area).boundingBox();
      if (!start || !end) throw new Error("the tab or the empty area is not visible");
      await page.mouse.move(start.x + 20, start.y + 10);
      await page.mouse.down();
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 5 });
      await page.mouse.up();
      await expect(workbench.tabs(area)).toHaveText([name]);
      await expect(workbench.tabs(area)).toHaveAttribute("aria-selected", "true");
      await expect(workbench.view(area)).toContainText(`Placeholder for ${name.toLowerCase()}`);
      await expect(workbench.tabs(other)).toHaveCount(2);
    });

    test("tabs that do not fit scroll, and the active one comes into view", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      for (let count = 4; count <= 9; count++) {
        await workbench.newTabButton(area).click();
        await expect(tabs).toHaveCount(count);
      }
      await expect(tabs.nth(8)).toBeInViewport({ ratio: 1 });
      await expect(tabs.nth(0)).not.toBeInViewport();
      await expect(workbench.newTabButton(area)).toBeInViewport({ ratio: 1 });

      await page.reload();
      await expect(tabs.nth(8)).toBeInViewport({ ratio: 1 });
    });

    test("dragging a tab moves it, which survives a reload", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      await workbench.dragTab(area, 0, 2);
      await page.mouse.up();
      await expect(tabs).toHaveText(titles(2, 3, 1));

      await workbench.dragTab(area, 1, 0);
      await page.mouse.up();
      await expect(tabs).toHaveText(titles(3, 2, 1));

      await page.reload();
      await expect(tabs).toHaveText(titles(3, 2, 1));
      await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
    });

    test("dragging an inactive tab does not select it, but clicking it afterwards does", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      await workbench.dragTab(area, 2, 0);
      await page.mouse.up();
      await expect(tabs).toHaveText(titles(3, 1, 2));
      await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");

      await tabs.nth(0).click();
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    });

    test("the other tabs make way during a drag, and go back when it returns", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      const lefts = async () => {
        const boxes = await Promise.all((await tabs.all()).map((tab) => tab.boundingBox()));
        return boxes.map((box) => Math.round(box?.x ?? Number.NaN));
      };
      const [first = 0, second = 0, third = 0] = await lefts();
      const box = await tabs.nth(0).boundingBox();
      if (!box) throw new Error("the tab is not visible");

      await workbench.dragTab(area, 0, 1);
      await expect.poll(lefts).toEqual([second, first, third]);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
      await expect.poll(lefts).toEqual([first, second, third]);
      await page.mouse.up();
      await expect(tabs).toHaveText(titles(1, 2, 3));
    });

    test("dragging a tab past the end of the row scrolls it", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      for (let count = 4; count <= 9; count++) {
        await workbench.newTabButton(area).click();
        await expect(tabs).toHaveCount(count);
      }

      // The pointer is held still, far to the left of the first tab in view, until that is the first of all.
      await workbench.dragTab(area, 8, 8, -1000);
      await expect(tabs.nth(0)).toBeInViewport({ ratio: 0.9 });
      await page.mouse.up();
      await expect(tabs).toHaveText(titles(9, 1, 2, 3, 4, 5, 6, 7, 8));
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
      await expect(tabs.nth(0)).toBeInViewport({ ratio: 1 });
    });

    test("a tab dropped in a place that is partly out of view comes into view", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      for (let count = 4; count <= 9; count++) {
        await workbench.newTabButton(area).click();
        await expect(tabs).toHaveCount(count);
      }
      await expect(tabs.nth(8)).toBeInViewport({ ratio: 1 });
      await tabs.nth(0).evaluate((tab) => {
        const row = tab.closest('[role="tablist"]');
        if (row) row.scrollLeft = 40;
      });
      await expect(tabs.nth(0)).not.toBeInViewport({ ratio: 0.9 });

      await workbench.dragTab(area, 1, 0);
      await page.mouse.up();
      await expect(tabs).toHaveText(titles(2, 1, 3, 4, 5, 6, 7, 8, 9));
      await expect(tabs.nth(0)).toBeInViewport({ ratio: 1 });
    });
  });
}

test("the same view can be closed in one window while another shows it", async ({
  page,
  context,
  workbench,
}) => {
  const other = await context.newPage();
  await page.goto("/");
  await other.goto("/");
  await workbench.closeTabButton("Main section", 1).click();
  await expect(workbench.tabs("Main section")).toHaveText(["Main view 2", "Main view 3"]);
  await expect(other.getByRole("main").getByRole("tab", { selected: true })).toHaveText("Main view 1");
  await expect(workbench.tabs("Main section")).toHaveText(["Main view 2", "Main view 3"]);
});

test("a tab dragged from the main section to the bottom panel shows there, also after a reload", async ({
  page,
  workbench,
}) => {
  await page.goto("/");
  const [main, bottom] = [workbench.tabs("Main section"), workbench.tabs("Bottom panel")];
  await main.nth(1).click();
  const expectMoved = async () => {
    await expect(main).toHaveText(["Main view 1", "Main view 3"]);
    await expect(bottom).toHaveText(["Bottom view 1", "Main view 2", "Bottom view 2", "Bottom view 3"]);
    await expect(bottom.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(workbench.panel("Bottom panel")).toContainText("Placeholder for main view 2");
    // It was the active one, so the next one took over.
    await expect(main.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("main")).toContainText("Placeholder for main view 3");
  };

  await workbench.dragTabOver("Main section", 1, 1);
  await page.mouse.up();
  await expectMoved();
  await expect(bottom.nth(1)).toBeFocused();

  await page.reload();
  await expectMoved();
});

test("a tab dragged from the bottom panel to the main section shows there, also after a reload", async ({
  page,
  workbench,
}) => {
  await page.goto("/");
  const [main, bottom] = [workbench.tabs("Main section"), workbench.tabs("Bottom panel")];
  const expectMoved = async () => {
    await expect(main).toHaveText(["Bottom view 1", "Main view 1", "Main view 2", "Main view 3"]);
    await expect(main.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("main")).toContainText("Placeholder for bottom view 1");
    await expect(bottom).toHaveText(["Bottom view 2", "Bottom view 3"]);
    await expect(bottom.nth(0)).toHaveAttribute("aria-selected", "true");
  };

  await workbench.dragTabOver("Bottom panel", 0, 0);
  await page.mouse.up();
  await expectMoved();
  await expect(main.nth(0)).toBeFocused();

  await page.reload();
  await expectMoved();
});

test("a tab can be dropped on the view below the other tabs, and go back the same way", async ({
  page,
  workbench,
}) => {
  await page.goto("/");
  const [main, bottom] = [workbench.tabs("Main section"), workbench.tabs("Bottom panel")];
  await workbench.dragTabOver("Main section", 2, 2, 100);
  await page.mouse.up();
  await expect(main).toHaveText(["Main view 1", "Main view 2"]);
  await expect(bottom).toHaveText(["Bottom view 1", "Bottom view 2", "Main view 3", "Bottom view 3"]);
  // Moving an inactive tab leaves the active one as it is.
  await expect(main.nth(0)).toHaveAttribute("aria-selected", "true");

  await workbench.dragTabOver("Bottom panel", 2, 1, 100);
  await page.mouse.up();
  await expect(main).toHaveText(["Main view 1", "Main view 3", "Main view 2"]);
  await expect(bottom).toHaveText(["Bottom view 1", "Bottom view 2", "Bottom view 3"]);
  await expect(main.nth(1)).toHaveAttribute("aria-selected", "true");
});

test("a dragged tab follows the pointer out of its row, and nothing changes when it returns", async ({
  page,
  workbench,
}) => {
  await page.goto("/");
  const [main, bottom] = [workbench.tabs("Main section"), workbench.tabs("Bottom panel")];
  const boxes = async () => {
    const all = await Promise.all(
      [...(await main.all()), ...(await bottom.all())].map((t) => t.boundingBox()),
    );
    return all.map((box) => ({ x: Math.round(box?.x ?? Number.NaN), y: Math.round(box?.y ?? Number.NaN) }));
  };
  const before = await boxes();
  const [first, second, third, target] = before;
  if (!first || !second || !third || !target) throw new Error("the tabs are not visible");
  const moveBy = (x: number, y: number) =>
    page.mouse.move(second.x + 20 + x, second.y + 10 + y, { steps: 5 });
  const tabAt = (x: number, y: number) => ({ x: second.x + x, y: second.y + y });

  // Over the view of its own area, its place in the row stays open.
  await moveBy(0, 0);
  await page.mouse.down();
  await moveBy(30, 100);
  await expect.poll(boxes).toEqual(before.with(1, tabAt(30, 100)));

  // Over the other area, the gap is in the row there, and the one in its own row closes.
  const down = target.y - second.y + 80;
  await moveBy(-200, down);
  await expect.poll(async () => (await boxes())[1]).toEqual(tabAt(-200, down));
  await expect.poll(async () => (await boxes())[2]).toEqual(second);
  await expect.poll(async () => (await boxes())[3]?.x).toBeGreaterThan(target.x + 50);

  await moveBy(0, 0);
  await expect.poll(boxes).toEqual(before);
  await page.mouse.up();
  await expect(main).toHaveText(["Main view 1", "Main view 2", "Main view 3"]);
  await expect(bottom).toHaveText(["Bottom view 1", "Bottom view 2", "Bottom view 3"]);
});

test("a tab let go over its own area goes back to its place without being selected", async ({
  page,
  workbench,
}) => {
  await page.goto("/");
  const main = workbench.tabs("Main section");
  const box = await main.nth(1).boundingBox();
  if (!box) throw new Error("the tab is not visible");
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 120, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => main.nth(1).boundingBox()).toEqual(box);
  await expect(main).toHaveText(["Main view 1", "Main view 2", "Main view 3"]);
  await expect(main.nth(0)).toHaveAttribute("aria-selected", "true");
});

test("straying a little from the row while reordering keeps the tab in its area", async ({
  page,
  workbench,
}) => {
  await page.goto("/");
  const bottom = workbench.tabs("Bottom panel");
  const box = await bottom.nth(0).boundingBox();
  if (!box) throw new Error("the tab is not visible");
  await workbench.dragTab("Bottom panel", 0, 1);
  await page.mouse.move(box.x + box.width * 1.5, box.y - 15);
  await page.mouse.up();
  await expect(bottom).toHaveText(["Bottom view 2", "Bottom view 1", "Bottom view 3"]);
  await expect(workbench.tabs("Main section")).toHaveCount(3);
});

for (const { area, title } of AREAS) {
  test(`the last tab of the ${area.toLowerCase()} can be dragged to the other area`, async ({
    page,
    workbench,
  }) => {
    await page.goto("/");
    const [other, otherTitle] =
      area === "Main section"
        ? (["Bottom panel", "Bottom view"] as const)
        : (["Main section", "Main view"] as const);
    await workbench.closeTabButton(area, 3).click();
    await workbench.closeTabButton(area, 2).click();
    await expect(workbench.tabs(area)).toHaveCount(1);
    const expectMoved = async () => {
      await expect(workbench.tabs(area)).toHaveCount(0);
      await expect(workbench.view(area)).toBeEmpty();
      await expect(workbench.newTabButton(area)).toBeVisible();
      const names = [`${otherTitle} 1`, `${title} 1`, `${otherTitle} 2`, `${otherTitle} 3`];
      await expect(workbench.tabs(other)).toHaveText(names);
      await expect(workbench.tabs(other).nth(1)).toHaveAttribute("aria-selected", "true");
    };

    await workbench.dragTabOver(area, 0, 1);
    await page.mouse.up();
    await expectMoved();
    await expect(workbench.tabs(other).nth(1)).toBeFocused();

    await page.reload();
    await expectMoved();
  });
}

test("a tab stays in the main section while the bottom panel is closed", async ({ page, workbench }) => {
  await page.goto("/");
  await workbench.closeButton("Bottom panel").click();
  const main = workbench.tabs("Main section");
  const box = await main.nth(0).boundingBox();
  if (!box) throw new Error("the tab is not visible");
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, (page.viewportSize()?.height ?? 0) - 5, { steps: 5 });
  await page.mouse.up();
  await expect(main).toHaveText(["Main view 1", "Main view 2", "Main view 3"]);
  await workbench.openButton("Bottom panel").click();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(3);
});

test("a new tab is not for a view that moved to the other area", async ({ page, workbench }) => {
  await page.goto("/");
  await workbench.dragTabOver("Main section", 1, 0);
  await page.mouse.up();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(4);
  await workbench.newTabButton("Main section").click();
  await expect(workbench.tabs("Main section")).toHaveText(["Main view 1", "Main view 3", "Main view 4"]);
});
