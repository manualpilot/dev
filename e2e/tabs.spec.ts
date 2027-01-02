import { expect, SHELL, tabTitle, test } from "./fixtures.ts";

const AREAS = ["Main section", "Bottom panel"] as const;

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
  await workbench.openRightPanel();
  await workbench.openTabs();
});

for (const area of AREAS) {
  test.describe(area, () => {
    const titles = (...views: number[]) => views.map((view) => tabTitle(area, view));

    test("the plus button opens a new tab at the end, which survives a reload", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      await workbench.addTab(area, 4);
      await expect(tabs).toHaveText(titles(1, 2, 3, 4));
      await expect(tabs.nth(3)).toHaveAttribute("aria-selected", "true");

      await page.reload();
      await expect(tabs).toHaveText(titles(1, 2, 3, 4));
      await expect(tabs.nth(3)).toHaveAttribute("aria-selected", "true");
    });

    test("the plus button has no tooltip", async ({ page, workbench }) => {
      const button = workbench.newTabButton(area);
      await button.hover();
      // Longer than a tooltip takes to show.
      await page.waitForTimeout(300);
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      await expect(button).not.toHaveAttribute("title");
    });

    test("a click on a tab puts the focus in its view, where the arrow keys stay", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      const input = (view: number) => workbench.viewInput(area, tabTitle(area, view));
      await tabs.nth(1).click();
      await expect(input(2)).toBeFocused();
      for (const key of ["ArrowRight", "ArrowLeft", "ArrowLeft"]) await page.keyboard.press(key);
      await expect(input(2)).toBeFocused();
      await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");

      // Also on the one that shows already, and the tab does not have it in between.
      await workbench.newTabButton(area).focus();
      await tabs.nth(1).hover();
      await page.mouse.down();
      await expect(workbench.newTabButton(area)).toBeFocused();
      await page.mouse.up();
      await expect(input(2)).toBeFocused();
    });

    test("the arrow keys go through the tabs from one that has the focus, and Enter goes to the view", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      await tabs.nth(0).focus();
      for (const index of [1, 2]) {
        await page.keyboard.press("ArrowRight");
        await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
        await expect(workbench.viewContent(area, tabTitle(area, index + 1))).toBeVisible();
        await expect(tabs.nth(index)).toBeFocused();
      }
      await page.keyboard.press("Enter");
      await expect(workbench.viewInput(area, tabTitle(area, 3))).toBeFocused();
    });

    test("closing an inactive tab leaves the active one as it is", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      await workbench.closeTabButton(area, 2).click();
      await expect(tabs).toHaveText(titles(1, 3));
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
      await expect(workbench.viewInput(area, tabTitle(area, 1))).toBeFocused();

      await page.reload();
      await expect(tabs).toHaveText(titles(1, 3));
    });

    test("closing the active tab moves to the next one, or else the one before", async ({
      page,
      workbench,
    }) => {
      const tabs = workbench.tabs(area);
      await tabs.nth(1).click();
      // With the keyboard, to check that the focus goes on to the view that takes over.
      await tabs.nth(1).focus();
      await page.keyboard.press("Tab");
      await expect(workbench.closeTabButton(area, 2)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(tabs).toHaveText(titles(1, 3));
      await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
      await expect(workbench.viewContent(area, tabTitle(area, 3))).toBeVisible();
      await expect(workbench.viewInput(area, tabTitle(area, 3))).toBeFocused();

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

      // The files of the main section are still there, and the first terminal is a new one.
      const view = area === "Main section" ? 4 : 1;
      await workbench.addTab(area, view);
      await expect(tabs).toHaveText(titles(view));
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    });

    test("a tab from the other area can be dropped in an empty one", async ({ page, workbench }) => {
      const other = area === "Main section" ? "Bottom panel" : "Main section";
      for (const view of [3, 2, 1]) await workbench.closeTabButton(area, view).click();
      await expect(workbench.tabs(area)).toHaveCount(0);

      const dragged = workbench.tabs(other).nth(1);
      const name = await dragged.innerText();
      const start = await dragged.boundingBox();
      const end = await workbench.tabSpace(area).boundingBox();
      if (!start || !end) throw new Error("the tab or the empty row is not visible");
      await page.mouse.move(start.x + 20, start.y + 10);
      await page.mouse.down();
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 5 });
      await page.mouse.up();
      await expect(workbench.tabs(area)).toHaveText([name]);
      await expect(workbench.tabs(area)).toHaveAttribute("aria-selected", "true");
      await expect(workbench.viewContent(area, name)).toBeVisible();
      await expect(workbench.tabs(other)).toHaveCount(2);
    });

    test("tabs that do not fit scroll, and the active one comes into view", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      for (let count = 4; count <= 9; count++) {
        await workbench.addTab(area, count);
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

    test("dragging a tab to the end of the row scrolls it", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      for (let count = 4; count <= 9; count++) {
        await workbench.addTab(area, count);
      }

      // The pointer is held still, on the left end of the first tab in view, until that is the first of all. Further to
      // the left is the panel on that side.
      const row = await tabs.nth(0).locator("xpath=ancestor::*[@role='tablist']").boundingBox();
      const last = await tabs.nth(8).boundingBox();
      if (!row || !last) throw new Error("the tabs are not visible");
      await workbench.dragTab(area, 8, 8, row.x + 10 - (last.x + last.width / 2));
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
        await workbench.addTab(area, count);
      }
      await expect(tabs.nth(8)).toBeInViewport({ ratio: 1 });
      await tabs.nth(0).evaluate((tab) => {
        const row = tab.closest('[role="tablist"]');
        if (row) row.scrollLeft = 30;
      });
      await expect(tabs.nth(0)).not.toBeInViewport({ ratio: 0.9 });

      // In the part that is in view, and not so close to the end of the row that it scrolls.
      await workbench.dragTab(area, 1, 0, 30);
      await page.mouse.up();
      await expect(tabs).toHaveText(titles(2, 1, 3, 4, 5, 6, 7, 8, 9));
      await expect(tabs.nth(0)).toBeInViewport({ ratio: 1 });
    });
  });
}

test("a tab dragged from the main section to the bottom panel shows there, also after a reload", async ({
  page,
  workbench,
}) => {
  const [main, bottom] = [workbench.tabs("Main section"), workbench.tabs("Bottom panel")];
  await main.nth(1).click();
  const expectMoved = async () => {
    await expect(main).toHaveText(["file-1", "file-3"]);
    await expect(bottom).toHaveText(["Terminal 1", "file-2", "Terminal 2", "Terminal 3"]);
    await expect(bottom.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(workbench.viewContent("Bottom panel", "file-2")).toBeVisible();
    // It was the active one, so the next one took over.
    await expect(main.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(workbench.viewContent("Main section", "file-3")).toBeVisible();
  };

  await workbench.dragTabOver("Main section", 1, 1);
  await page.mouse.up();
  await expectMoved();
  await expect(workbench.viewInput("Bottom panel", "file-2")).toBeFocused();

  await page.reload();
  await expectMoved();
});

test("a tab dragged from the bottom panel to the main section shows there, also after a reload", async ({
  page,
  workbench,
}) => {
  const [main, bottom] = [workbench.tabs("Main section"), workbench.tabs("Bottom panel")];
  const expectMoved = async () => {
    await expect(main).toHaveText(["Terminal 1", "file-1", "file-2", "file-3"]);
    await expect(main.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(workbench.viewContent("Main section", "Terminal 1")).toBeVisible();
    await expect(bottom).toHaveText(["Terminal 2", "Terminal 3"]);
    await expect(bottom.nth(0)).toHaveAttribute("aria-selected", "true");
  };

  await workbench.dragTabOver("Bottom panel", 0, 0);
  await page.mouse.up();
  await expectMoved();
  await expect(workbench.viewInput("Main section", "Terminal 1")).toBeFocused();

  await page.reload();
  await expectMoved();
});

test("moving an inactive tab to the other area leaves the active one as it is", async ({
  page,
  workbench,
}) => {
  const [main, bottom] = [workbench.tabs("Main section"), workbench.tabs("Bottom panel")];
  await workbench.dragTabOver("Main section", 2, 2);
  await page.mouse.up();
  await expect(main).toHaveText(["file-1", "file-2"]);
  await expect(bottom).toHaveText(["Terminal 1", "Terminal 2", "file-3", "Terminal 3"]);
  await expect(main.nth(0)).toHaveAttribute("aria-selected", "true");

  await workbench.dragTabOver("Bottom panel", 2, 1);
  await page.mouse.up();
  await expect(main).toHaveText(["file-1", "file-3", "file-2"]);
  await expect(bottom).toHaveText(["Terminal 1", "Terminal 2", "Terminal 3"]);
  await expect(main.nth(1)).toHaveAttribute("aria-selected", "true");
});

test("a dragged tab follows the pointer out of its row, and nothing changes when it returns", async ({
  page,
  workbench,
}) => {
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

  // A bit beside its own row, its place there stays open.
  await moveBy(0, 0);
  await page.mouse.down();
  await moveBy(30, 40);
  await expect.poll(boxes).toEqual(before.with(1, tabAt(30, 40)));

  // Where there is no row, it has no place in any.
  await moveBy(30, 100);
  await expect.poll(boxes).toEqual(before.with(1, tabAt(30, 100)).with(2, second));
  await expect(page.locator("[data-drop]")).toHaveCount(0);

  // Over the other row, the gap is there.
  const down = target.y - second.y + 5;
  await moveBy(-60, down);
  await expect.poll(async () => (await boxes())[1]).toEqual(tabAt(-60, down));
  await expect.poll(async () => (await boxes())[2]).toEqual(second);
  await expect.poll(async () => (await boxes())[3]?.x).toBeGreaterThan(target.x + 50);

  await moveBy(0, 0);
  await expect.poll(boxes).toEqual(before);
  await page.mouse.up();
  await expect(main).toHaveText(["file-1", "file-2", "file-3"]);
  await expect(bottom).toHaveText(["Terminal 1", "Terminal 2", "Terminal 3"]);
});

test("a tab let go beside its own row goes back to its place without being selected", async ({
  page,
  workbench,
}) => {
  const main = workbench.tabs("Main section");
  const box = await main.nth(1).boundingBox();
  if (!box) throw new Error("the tab is not visible");
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 120, { steps: 5 });
  await page.mouse.move(box.x + 20, box.y + 45, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => main.nth(1).boundingBox()).toEqual(box);
  await expect(main).toHaveText(["file-1", "file-2", "file-3"]);
  await expect(main.nth(0)).toHaveAttribute("aria-selected", "true");
});

test("straying a little from the row while reordering keeps the tab in its area", async ({
  page,
  workbench,
}) => {
  const bottom = workbench.tabs("Bottom panel");
  const box = await bottom.nth(0).boundingBox();
  if (!box) throw new Error("the tab is not visible");
  await workbench.dragTab("Bottom panel", 0, 1);
  await page.mouse.move(box.x + box.width * 1.5, box.y - 15);
  await page.mouse.up();
  await expect(bottom).toHaveText(["Terminal 2", "Terminal 1", "Terminal 3"]);
  await expect(workbench.tabs("Main section")).toHaveCount(3);
});

for (const area of AREAS) {
  test(`the last tab of the ${area.toLowerCase()} can be dragged to the other area`, async ({
    page,
    workbench,
  }) => {
    const other = area === "Main section" ? "Bottom panel" : "Main section";
    await workbench.closeTabButton(area, 3).click();
    await workbench.closeTabButton(area, 2).click();
    await expect(workbench.tabs(area)).toHaveCount(1);
    const expectMoved = async () => {
      await expect(workbench.tabs(area)).toHaveCount(0);
      await expect(workbench.view(area)).toBeEmpty();
      await expect(workbench.newTabButton(area)).toBeVisible();
      const names = [tabTitle(other, 1), tabTitle(area, 1), tabTitle(other, 2), tabTitle(other, 3)];
      await expect(workbench.tabs(other)).toHaveText(names);
      await expect(workbench.tabs(other).nth(1)).toHaveAttribute("aria-selected", "true");
    };

    await workbench.dragTabOver(area, 0, 1);
    await page.mouse.up();
    await expectMoved();
    await expect(workbench.viewInput(other, tabTitle(area, 1))).toBeFocused();

    await page.reload();
    await expectMoved();
  });
}

test("a tab cannot go to the bottom panel while that is closed", async ({ page, workbench }) => {
  await workbench.closeButton("Bottom panel").click();
  const main = workbench.tabs("Main section");
  const box = await main.nth(0).boundingBox();
  if (!box) throw new Error("the tab is not visible");
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, (page.viewportSize()?.height ?? 0) - 5, { steps: 5 });
  await page.mouse.up();
  await expect(main).toHaveText(["file-2", "file-3"]);
  await expect(workbench.hoveringItems()).toHaveText(["file-1"]);
  await workbench.hovering("file-1").minimizeButton.click();
  await workbench.openButton("Bottom panel").click();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(3);
});

test("a new terminal is not one that moved to the main section", async ({ page, workbench }) => {
  await workbench.dragTabOver("Bottom panel", 1, 0);
  await page.mouse.up();
  await expect(workbench.tabs("Main section")).toHaveCount(4);
  await workbench.addTerminal();
  expect(await workbench.viewIds("Bottom panel")).toEqual(["terminal-1", "terminal-3", "terminal-4"]);
});

test("a new terminal gets the lowest number that is left", async ({ workbench }) => {
  await workbench.closeTabButton("Bottom panel", 2).click();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(2);
  await workbench.addTerminal();
  expect(await workbench.viewIds("Bottom panel")).toEqual(["terminal-1", "terminal-3", "terminal-2"]);
});

for (const area of AREAS) {
  test(`the middle button closes a tab in the ${area.toLowerCase()}, and leaves the focus`, async ({
    page,
    workbench,
  }) => {
    const tabs = workbench.tabs(area);
    const content = workbench.viewInput(area, tabTitle(area, 1));
    await content.focus();
    await tabs.nth(1).click({ button: "middle" });
    await expect(tabs).toHaveText([tabTitle(area, 1), tabTitle(area, 3)]);
    await expect(content).toBeFocused();
    // The right one does not.
    await tabs.nth(1).click({ button: "right" });
    await tabs.nth(0).click({ button: "middle" });
    await expect(tabs).toHaveText([tabTitle(area, 3)]);
    await expect(workbench.viewInput(area, tabTitle(area, 3))).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test(`a double click next to the plus button of the ${area.toLowerCase()} opens a tab`, async ({
    workbench,
  }) => {
    await workbench.tabSpace(area).dblclick({ position: { x: 200, y: 18 } });
    if (area === "Main section") await workbench.newTabItems().filter({ hasText: "Terminal" }).click();
    const names = [1, 2, 3].map((view) => tabTitle(area, view));
    await expect(workbench.tabs(area)).toHaveText([...names, SHELL]);
    await expect(workbench.viewInput(area, SHELL)).toBeFocused();
  });

  test(`the plus button of the ${area.toLowerCase()} and the room next to it have a context menu`, async ({
    page,
    workbench,
  }) => {
    const [button, space, items] = [
      workbench.newTabButton(area),
      workbench.tabSpace(area),
      workbench.tabSpaceItems(),
    ];
    const labels = area === "Main section" ? ["New Terminal", "New Buffer"] : ["New Terminal"];
    const names = [1, 2, 3].map((view) => tabTitle(area, view));
    const box = await space.boundingBox();
    if (!box) throw new Error("the row of tabs is not visible");

    await space.click({ button: "right", position: { x: 200, y: 18 } });
    await expect(items).toHaveText(labels);
    await expect(async () => {
      const menu = await page.getByRole("menu").boundingBox();
      expect(Math.abs((menu?.x ?? 0) - (box.x + 200))).toBeLessThan(4);
      expect(Math.abs((menu?.y ?? 0) - (box.y + 18))).toBeLessThan(4);
    }).toPass({ timeout: 3000 });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(workbench.tabs(area)).toHaveText(names);

    await space.click({ button: "right", position: { x: 200, y: 18 } });
    await items.filter({ hasText: "New Terminal" }).click();
    await expect(workbench.tabs(area)).toHaveText([...names, SHELL]);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(workbench.viewInput(area, SHELL)).toBeFocused();

    // It takes the place of the menu that a click opens, and the other way around.
    if (area === "Main section") {
      await button.click();
      await expect(workbench.newTabItems()).toHaveCount(2);
    }
    await button.click({ button: "right" });
    await expect(items).toHaveText(labels);
    await expect(page.getByRole("menu")).toHaveCount(1);
    if (area === "Main section") {
      await button.click();
      await expect(workbench.newTabItems()).toHaveText(["Terminal", "Buffer"]);
      await expect(page.getByRole("menu")).toHaveCount(1);
      // That menu does not have one itself.
      await workbench.newTabItems().first().click({ button: "right" });
      await expect(items).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);

      await button.click({ button: "right" });
      await items.filter({ hasText: "New Buffer" }).click();
      await expect(workbench.tabs(area)).toHaveText([...names, SHELL, /^Buffer_/]);
      await expect(workbench.view(area).getByRole("textbox", { name: /^Buffer_/ })).toBeFocused();
    }
  });

  test(`a double click renames a tab in the ${area.toLowerCase()}, also after a reload`, async ({
    page,
    workbench,
  }) => {
    const tabs = workbench.tabs(area);
    const input = workbench.tabNameInput(area);
    const before = await tabs.nth(1).boundingBox();
    await tabs.nth(1).dblclick();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(tabTitle(area, 2));
    // The tab is as wide as before, and there is nothing next to it that moves.
    const parent = await input.locator("xpath=ancestor::*[@data-view]").boundingBox();
    // It has a line on its right side.
    expect(parent?.width).toBeCloseTo((before?.width ?? 0) + 1, 0);
    // The old name is selected, so typing replaces it.
    await page.keyboard.type("mine");
    await page.keyboard.press("Enter");
    const names = [tabTitle(area, 1), "mine", tabTitle(area, 3)];
    await expect(tabs).toHaveText(names);
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(workbench.viewContent(area, "mine")).toBeVisible();
    await expect(workbench.viewInput(area, "mine")).toBeFocused();

    await workbench.dragTab(area, 1, 0);
    await page.mouse.up();
    await page.reload();
    await expect(tabs).toHaveText(["mine", tabTitle(area, 1), tabTitle(area, 3)]);
    await expect(workbench.viewContent(area, "mine")).toBeVisible();
  });

  test(`Escape keeps the name of a tab in the ${area.toLowerCase()}, as does an empty one for a file`, async ({
    page,
    workbench,
  }) => {
    const tabs = workbench.tabs(area);
    const names = [1, 2, 3].map((view) => tabTitle(area, view));
    const attempts = [
      ["other", "Escape"],
      ["  ", "Enter"],
    ] as const;
    for (const [text, key] of area === "Main section" ? attempts : attempts.slice(0, 1)) {
      await tabs.nth(0).dblclick();
      await workbench.tabNameInput(area).fill(text);
      await page.keyboard.press(key);
      await expect(tabs).toHaveText(names);
      await expect(workbench.viewInput(area, tabTitle(area, 1))).toBeFocused();
    }
  });

  test(`a tab in the ${area.toLowerCase()} can be closed while it is renamed`, async ({ workbench }) => {
    const tabs = workbench.tabs(area);
    await tabs.nth(1).dblclick();
    await workbench.tabNameInput(area).fill("mine");
    await workbench.closeTabButton(area, 2).click();
    await expect(tabs).toHaveText([tabTitle(area, 1), tabTitle(area, 3)]);
    await expect(workbench.viewInput(area, tabTitle(area, 3))).toBeFocused();
  });
}

for (const area of AREAS) {
  test.describe(`the context menu of a tab in the ${area.toLowerCase()}`, () => {
    const titles = (...views: number[]) => views.map((view) => tabTitle(area, view));

    test("renames it, without selecting it", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      const { rename } = await workbench.openTabMenu(area, 1);
      await rename.click();
      await expect(workbench.tabNameInput(area)).toBeFocused();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(workbench.tabNameInput(area)).toBeFocused();
      await page.keyboard.type("mine");
      await page.keyboard.press("Enter");
      await expect(tabs).toHaveText([tabTitle(area, 1), "mine", tabTitle(area, 3)]);
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
      await expect(workbench.viewInput(area, tabTitle(area, 1))).toBeFocused();
    });

    test("closes it", async ({ workbench }) => {
      const tabs = workbench.tabs(area);
      const { close } = await workbench.openTabMenu(area, 1);
      await close.click();
      await expect(tabs).toHaveText(titles(1, 3));
      await expect(workbench.viewInput(area, tabTitle(area, 1))).toBeFocused();
    });

    test("closes all tabs of the area", async ({ page, workbench }) => {
      const other = area === "Main section" ? "Bottom panel" : "Main section";
      const { closeAll } = await workbench.openTabMenu(area, 1);
      await closeAll.click();
      await expect(workbench.tabs(area)).toHaveCount(0);
      await expect(workbench.newTabButton(area)).toBeFocused();
      await page.reload();
      await expect(workbench.tabs(other)).toHaveCount(3);
      await expect(workbench.tabs(area)).toHaveCount(0);
    });

    test("closes the others, if there are any", async ({ page, workbench }) => {
      const tabs = workbench.tabs(area);
      const { closeOthers } = await workbench.openTabMenu(area, 1);
      await closeOthers.click();
      await expect(tabs).toHaveText(titles(2));
      await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
      await expect(workbench.viewContent(area, tabTitle(area, 2))).toBeVisible();
      await expect(workbench.viewInput(area, tabTitle(area, 2))).toBeFocused();

      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect((await workbench.openTabMenu(area, 0)).closeOthers).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(workbench.viewInput(area, tabTitle(area, 2))).toBeFocused();
    });
  });
}

test("a new terminal does not have the name of one that was closed", async ({ page, workbench }) => {
  await workbench.tabs("Bottom panel").nth(0).dblclick();
  await page.keyboard.type("server");
  // The one with the field does not count.
  await workbench.tabs("Bottom panel").nth(0).click();
  await expect(workbench.tabs("Bottom panel")).toHaveText(["server", "Terminal 2", "Terminal 3"]);
  await expect(workbench.viewInput("Bottom panel", "Terminal 2")).toBeFocused();
  await workbench.panel("Bottom panel").getByRole("button", { name: "Close server" }).click();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(2);
  await workbench.addTerminal();
  expect(await workbench.viewIds("Bottom panel")).toEqual(["terminal-2", "terminal-3", "terminal-1"]);
});
