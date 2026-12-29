import { expect, SHELL, tabTitle, test, type Workbench } from "./fixtures.ts";

test.use({ hasDataSources: false });

const SIDES = [
  { side: "left", panel: "Left panel", own: "Worktree" },
  { side: "right", panel: "Right panel", own: "Port Forwarding" },
] as const;

const TABS = [
  { area: "Main section", kind: "File" },
  { area: "Bottom panel", kind: "Terminal" },
] as const;

const expectIcons = async (workbench: Workbench, side: "left" | "right", names: string[]) => {
  await expect.poll(() => workbench.iconNames(side)).toEqual(names);
};

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
  await workbench.openRightPanel();
});

for (const { side, panel, own } of SIDES) {
  for (const { area, kind } of TABS) {
    const first = tabTitle(area, 1);
    const second = tabTitle(area, 2);

    test(`a tab goes from the ${area.toLowerCase()} to the ${side} bar and back, also after a reload`, async ({
      page,
      workbench,
    }) => {
      for (const view of [1, 2]) await workbench.addTab(area, view);
      const icon = workbench.icons(side).nth(1);
      const expectMoved = async () => {
        await expect(workbench.tabs(area)).toHaveText([first]);
        await expect(workbench.tabs(area)).toHaveAttribute("aria-selected", "true");
        await expectIcons(workbench, side, [own, `${second} (${kind})`]);
        await expect(icon).toHaveAttribute("aria-pressed", "true");
        await expect(workbench.sideInput(panel, second)).toBeAttached();
      };
      await workbench.dragTabToIcon([area, 1], [side, 0], { x: 0, y: 30 });
      await page.mouse.up();
      await expectMoved();
      await expect(workbench.sideInput(panel, second)).toBeFocused();
      await page.reload();
      await expectMoved();

      await icon.hover();
      await expect(page.getByRole("tooltip")).toHaveText(`${second} (${kind})`);

      await workbench.dragIconToTab([side, 1], [area, 0], { x: -20, y: 0 });
      await page.mouse.up();
      const expectBack = async () => {
        await expect(workbench.tabs(area)).toHaveText([second, first]);
        await expect(workbench.tabs(area).nth(0)).toHaveAttribute("aria-selected", "true");
        await expectIcons(workbench, side, [own]);
        await expect(workbench.panel(panel)).toContainText(own);
      };
      await expectBack();
      await expect(workbench.viewInput(area, second)).toBeFocused();
      await page.reload();
      await expectBack();
    });
  }

  test(`the icon of a tab opens and closes the ${side} panel, and passes the focus on`, async ({
    page,
    workbench,
  }) => {
    await workbench.focusFirstTerminal();
    await workbench.dragTabToIcon(["Bottom panel", 0], [side, 0]);
    await page.mouse.up();
    const names = [`${SHELL} (Terminal)`, own];
    await expectIcons(workbench, side, names);
    const icon = workbench.icons(side).nth(0);
    const input = workbench.sideInput(panel, SHELL);
    await expect(input).toBeFocused();

    await icon.click();
    await expect(workbench.panel(panel)).toHaveCount(0);
    await expect(icon).toBeFocused();
    await icon.click();
    await expect(input).toBeFocused();

    await workbench.icon(panel).click();
    await expect(workbench.panel(panel)).toContainText(own);
    await expect(input).toHaveCount(0);
    await expect(workbench.icon(panel)).toBeFocused();
    await icon.click();
    await expect(input).toBeFocused();
  });

  test(`a tab in the closed ${side} panel is only an icon until that is clicked`, async ({
    page,
    workbench,
  }) => {
    await workbench.icon(panel).click();
    await expect(workbench.panel(panel)).toHaveCount(0);
    await workbench.dragTabToIcon(["Bottom panel", 0], [side, 0]);
    await page.mouse.up();
    await expectIcons(workbench, side, [`${SHELL} (Terminal)`, own]);
    await expect(workbench.panel(panel)).toHaveCount(0);
    const icon = workbench.icons(side).nth(0);
    await expect(icon).toBeFocused();
    await icon.click();
    await expect(workbench.sideInput(panel, SHELL)).toBeFocused();
  });

  test(`a tab can be dropped on the ${side} panel, and its icon on the view below the tabs`, async ({
    page,
    workbench,
  }) => {
    await workbench.addTab("Main section", 1);
    const target = await workbench.panel(panel).boundingBox();
    const tab = await workbench.tabs("Main section").nth(0).boundingBox();
    if (!target || !tab) throw new Error("the panel or the tab is not visible");
    await page.mouse.move(tab.x + 20, tab.y + 10);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 5 });
    await page.mouse.up();
    await expectIcons(workbench, side, [own, "file-1 (File)"]);
    await expect(workbench.sideInput(panel, "file-1")).toBeFocused();
    await expect(workbench.tabs("Main section")).toHaveCount(0);

    const icon = await workbench.icons(side).nth(1).boundingBox();
    const main = await workbench.view("Main section").boundingBox();
    if (!icon || !main) throw new Error("the icon or the main section is not visible");
    await page.mouse.move(icon.x + 10, icon.y + 10);
    await page.mouse.down();
    await page.mouse.move(main.x + main.width / 2, main.y + main.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(workbench.tabs("Main section")).toHaveText(["file-1"]);
    await expectIcons(workbench, side, [own]);
  });

  test(`the context menu of an icon in the ${side} bar renames a terminal, and closes it`, async ({
    page,
    workbench,
  }) => {
    await workbench.dragTabToIcon(["Bottom panel", 0], [side, 0]);
    await page.mouse.up();
    await expectIcons(workbench, side, [`${SHELL} (Terminal)`, own]);
    const input = workbench.iconNameInput();
    const { rename } = await workbench.openIconMenu(side, 0);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await rename.click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(SHELL);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 1 });
    await page.keyboard.type("server");
    await page.keyboard.press("Enter");
    await expect(input).toHaveCount(0);
    await expectIcons(workbench, side, ["server (Terminal)", own]);
    await expect(workbench.sideInput(panel, "server")).toBeFocused();

    // Escape keeps the name.
    await (await workbench.openIconMenu(side, 0)).rename.click();
    await input.fill("other");
    await page.keyboard.press("Escape");
    await expect(input).toHaveCount(0);
    await expectIcons(workbench, side, ["server (Terminal)", own]);

    await page.reload();
    await expectIcons(workbench, side, ["server (Terminal)", own]);
    await (await workbench.openIconMenu(side, 0)).close.click();
    await expectIcons(workbench, side, [own]);
    await expect(workbench.panel(panel)).toContainText(own);
    await expect(workbench.icon(panel)).toBeFocused();
  });

  test(`the last tab that leaves the ${side} bar takes the panel along, until another comes`, async ({
    page,
    workbench,
  }) => {
    const other = side === "left" ? "right" : "left";
    await workbench.dragTabToIcon(["Bottom panel", 0], [side, 0]);
    await page.mouse.up();
    await workbench.dragIcon([side, 1], [other, 0]);
    await page.mouse.up();
    await expectIcons(workbench, side, [`${SHELL} (Terminal)`]);
    await (await workbench.openIconMenu(side, 0)).close.click();
    await expectIcons(workbench, side, []);
    await expect(workbench.panel(panel)).toHaveCount(0);
    await expect(workbench.handle(panel)).toHaveCount(0);

    await workbench.addTab("Main section", 1);
    const tab = await workbench.tabs("Main section").boundingBox();
    const bar = await workbench.bar(side).boundingBox();
    if (!tab || !bar) throw new Error("the tab or the bar is not visible");
    await page.mouse.move(tab.x + 20, tab.y + 10);
    await page.mouse.down();
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2, { steps: 5 });
    await page.mouse.up();
    await expectIcons(workbench, side, ["file-1 (File)"]);
    await expect(workbench.sideInput(panel, "file-1")).toBeFocused();
  });
}

test("the icon of a file can be renamed, which renames the file", async ({ page, workbench }) => {
  await workbench.addFile("notes.txt");
  await workbench.dragTabToIcon(["Main section", 0], ["right", 0]);
  await page.mouse.up();
  await (await workbench.openIconMenu("right", 0)).rename.click();
  const input = workbench.iconNameInput();
  await expect(input).toBeFocused();
  // Only what comes before the extension is selected.
  await page.keyboard.type("todo");
  await page.keyboard.press("Enter");
  await expectIcons(workbench, "right", ["todo.txt (File)", "Port Forwarding"]);
  await expect(input).toHaveCount(0);
  await expect(workbench.sideInput("Right panel", "todo.txt")).toBeFocused();
  await expect(workbench.panel("Left panel").getByRole("treeitem", { name: "todo.txt" })).toBeVisible();
});

test("a file in a side panel goes to the main section when it is opened there", async ({
  page,
  workbench,
}) => {
  await workbench.addFile("notes.txt");
  await workbench.dragTabToIcon(["Main section", 0], ["right", 0]);
  await page.mouse.up();
  await expectIcons(workbench, "right", ["notes.txt (File)", "Port Forwarding"]);
  await workbench.panel("Left panel").getByRole("treeitem", { name: "notes.txt" }).click();
  await expect(workbench.tabs("Main section")).toHaveText(["notes.txt"]);
  await expectIcons(workbench, "right", ["Port Forwarding"]);
  await expect(workbench.panel("Right panel")).toContainText("Port Forwarding");
});

test("a buffer in a side panel shows that it is not saved, and can be saved", async ({ page, workbench }) => {
  const name = await workbench.addBuffer();
  await workbench.dragTabToIcon(["Main section", 0], ["right", 0]);
  await page.mouse.up();
  await expectIcons(workbench, "right", [`${name} (Buffer)`, "Port Forwarding"]);
  await expect(workbench.sideInput("Right panel", name)).toBeFocused();
  await expect(workbench.bar("right").getByRole("img", { name: "Not saved" })).toHaveCount(1);

  await page.keyboard.type("text");
  await (await workbench.openIconMenu("right", 0)).close.click();
  const modal = workbench.closeTabModal(name);
  await expect(modal).toContainText("This buffer is not saved");
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toHaveCount(0);

  await workbench.sideInput("Right panel", name).focus();
  await page.keyboard.press("Control+s");
  const { pathInput } = workbench.saveBuffer();
  await pathInput.fill("kept.txt");
  await pathInput.press("Enter");
  await expectIcons(workbench, "right", ["kept.txt (File)", "Port Forwarding"]);
  await expect(workbench.sideInput("Right panel", "kept.txt")).toBeFocused();
  await expect(workbench.bar("right").getByRole("img", { name: "Not saved" })).toHaveCount(0);
});

test("an icon asks before it closes a terminal where a program runs", async ({ page, workbench }) => {
  await workbench.focusFirstTerminal();
  await page.keyboard.type("sleep 100\n");
  await expect(workbench.tabs("Bottom panel")).toHaveText(["sleep"]);
  await workbench.dragTabToIcon(["Bottom panel", 0], ["left", 0]);
  await page.mouse.up();
  await expectIcons(workbench, "left", ["sleep (Terminal)", "Worktree"]);
  await (await workbench.openIconMenu("left", 0)).close.click();
  const modal = workbench.closeTabModal("sleep");
  await expect(modal).toContainText("sleep is running");
  await modal.getByRole("button", { name: "Close tab" }).click();
  await expectIcons(workbench, "left", ["Worktree"]);
  await expect(modal).toHaveCount(0);
});

test("a terminal in a side panel goes away when its shell ends", async ({ page, workbench }) => {
  await workbench.focusFirstTerminal();
  await workbench.dragTabToIcon(["Bottom panel", 0], ["right", 0]);
  await page.mouse.up();
  await expect(workbench.sideInput("Right panel", SHELL)).toBeFocused();
  await page.keyboard.type("exit\n");
  await expectIcons(workbench, "right", ["Port Forwarding"]);
  await expect(workbench.icon("Right panel")).toBeFocused();
});

test("a new terminal is not one that is in a side panel", async ({ page, workbench }) => {
  await workbench.dragTabToIcon(["Bottom panel", 0], ["left", 0]);
  await page.mouse.up();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(0);
  await workbench.newTabButton("Bottom panel").click();
  await expect(workbench.tabs("Bottom panel")).toHaveText([SHELL]);
  expect(await workbench.viewIds("Bottom panel")).toEqual(["terminal-2"]);
});

test("the icons that are not for a tab stay in the bars, and have no context menu", async ({
  page,
  workbench,
}) => {
  await workbench.addTab("Main section", 1);
  await workbench.dragIconToTab(["left", 0], ["Main section", 0]);
  // The row makes no room.
  await expect(page.locator("[data-drop]")).toHaveAttribute("role", "toolbar");
  await page.mouse.up();
  await expect(workbench.tabs("Main section")).toHaveText(["file-1"]);
  await expect.poll(async () => (await workbench.iconNames("left")).length).toBe(1);

  await workbench.icon("Left panel").click({ button: "right" });
  await page.waitForTimeout(200);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("the icons of tabs are only in their own session, and the others in every one", async ({
  page,
  workbench,
}) => {
  await workbench.dragTabToIcon(["Bottom panel", 0], ["left", 0]);
  await page.mouse.up();
  await expectIcons(workbench, "left", [`${SHELL} (Terminal)`, "Worktree"]);
  await workbench.dragIcon(["right", 0], ["left", 1]);
  await page.mouse.up();
  await expectIcons(workbench, "left", [`${SHELL} (Terminal)`, "Port Forwarding", "Worktree"]);

  await workbench.addSession("other");
  await expect(workbench.tabs("Bottom panel")).toHaveCount(1);
  await expectIcons(workbench, "left", ["Port Forwarding", "Worktree"]);
  await workbench.sessions().nth(0).click();
  await expectIcons(workbench, "left", [`${SHELL} (Terminal)`, "Port Forwarding", "Worktree"]);
});

test("a tab makes room for an icon in the bar, and an icon for a tab in the row", async ({
  page,
  workbench,
}) => {
  await workbench.addTab("Main section", 1);
  const top = async () => Math.round((await workbench.icon("Left panel").boundingBox())?.y ?? Number.NaN);
  const left = async () =>
    Math.round((await workbench.tabs("Main section").last().boundingBox())?.x ?? Number.NaN);
  const topBefore = await top();
  await workbench.dragTabToIcon(["Main section", 0], ["left", 0]);
  await expect.poll(top).toBe(topBefore + 32);
  await page.mouse.up();
  await expect(workbench.icons("left")).toHaveCount(2);

  await workbench.addTab("Main section", 2);
  const leftBefore = await left();
  await workbench.dragIconToTab(["left", 0], ["Main section", 0], { x: -20, y: 0 });
  await expect.poll(left).toBe(leftBefore + 100);
  await page.mouse.up();
  await expect(workbench.tabs("Main section")).toHaveText(["file-1", "file-2"]);
});

test("icons that do not fit scroll, and the active one comes into view", async ({ page, workbench }) => {
  await page.setViewportSize({ width: 1280, height: 300 });
  const icons = workbench.icons("left");
  for (let count = 2; count <= 9; count++) {
    if ((await workbench.tabs("Bottom panel").count()) === 0) {
      await workbench.newTabButton("Bottom panel").click();
      await expect(workbench.tabs("Bottom panel")).toHaveCount(1);
    }
    await workbench.dragTabToIcon(["Bottom panel", 0], ["left", 0]);
    await page.mouse.up();
    await expect(icons).toHaveCount(count);
  }
  await expect(workbench.icon("Left panel")).not.toBeInViewport();
  await expect(workbench.bar("left")).toHaveCSS("width", "36px");
  await workbench.icon("Left panel").click();
  await page.reload();
  await expect(workbench.icon("Left panel")).toBeInViewport({ ratio: 1 });
});
