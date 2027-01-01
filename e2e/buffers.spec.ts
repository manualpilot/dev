import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, SHELL, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";

test.beforeEach(({ workbench }) => workbench.open());

test("a new tab in the main section is for a terminal or a buffer, and one in the bottom panel for a terminal", async ({
  page,
  workbench,
}) => {
  const [button, items] = [workbench.newTabButton(MAIN), workbench.newTabItems()];
  await button.click();
  await expect(items).toHaveText(["Terminal", "Buffer"]);
  await expect(page.getByRole("menu", { name: "New tab" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(workbench.tabs(MAIN)).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu", { name: "New tab" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(workbench.tabs(MAIN)).toHaveText([SHELL]);
  await expect(workbench.viewInput(MAIN, SHELL)).toBeFocused();
  // Longer than it takes for the menu to go away.
  await expect(items).toHaveCount(0);
  await expect(workbench.viewInput(MAIN, SHELL)).toBeFocused();

  await workbench.addTerminal();
  await expect(items).toHaveCount(0);
  await expect(workbench.tabs("Bottom panel")).toHaveCount(2);
});

test("the menu for a new tab opens where the double click is, or else at the button", async ({
  page,
  workbench,
}) => {
  const menu = page.getByRole("menu", { name: "New tab" });
  const space = await workbench.tabSpace(MAIN).boundingBox();
  const button = await workbench.newTabButton(MAIN).boundingBox();
  if (!space || !button) throw new Error("the row of tabs is not visible");
  const expectAt = (x: number, y: number) =>
    expect(async () => {
      const box = await menu.boundingBox();
      expect(Math.abs((box?.x ?? 0) - x)).toBeLessThan(2);
      expect(Math.abs((box?.y ?? 0) - y)).toBeLessThan(2);
    }).toPass({ timeout: 3000 });
  await workbench.tabSpace(MAIN).dblclick({ position: { x: 300, y: 18 } });
  await expectAt(space.x + 300, space.y + 18);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await workbench.newTabButton(MAIN).click();
  await expectAt(button.x, button.y + button.height + 2);
});

test("a new buffer has the time in its name and takes what is typed, but is not in the worktree", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  const before = readdirSync(repository);
  const toName = (time: number) =>
    page.evaluate((time) => {
      const date = new Date(time);
      const pad = (number: number) => String(number).padStart(2, "0");
      const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
      return `Buffer_${day}_${[date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(":")}`;
    }, time);
  const earliest = await toName(Date.now());
  const name = await workbench.addBuffer();
  expect(name).toMatch(/^Buffer_\d{4}-\d\d-\d\d_\d\d:\d\d:\d\d$/);
  expect(name >= earliest && name <= (await toName(Date.now()))).toBe(true);
  await expect(workbench.unsavedMarks(MAIN)).toHaveCount(1);
  await page.keyboard.type("some text");

  const other = new Workbench(await context.newPage());
  await other.open();
  await page.reload();
  for (const viewer of [other, workbench]) {
    await expect(viewer.tabs(MAIN)).toHaveText([name]);
    await expect(viewer.unsavedMarks(MAIN)).toHaveCount(1);
    await expect(viewer.view(MAIN).locator(".view-lines")).toHaveText("some text");
  }
  expect(readdirSync(repository)).toEqual(before);

  // It belongs to the session.
  await workbench.addSession("other");
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
});

test("Control and S ask where to save a buffer, which goes on as that file", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  mkdirSync(join(repository, "source/deep"), { recursive: true });
  const name = await workbench.addBuffer();
  await page.keyboard.type("const a = 1;");
  const other = new Workbench(await context.newPage());
  await other.open();
  await expect(other.tabs(MAIN)).toHaveText([name]);

  const { modal, pathInput, pathOptions, cancelButton } = workbench.saveBuffer();
  await page.keyboard.press("Control+s");
  await expect(modal).toHaveAccessibleName(`Save ${name}`);
  await expect(pathInput).toBeFocused();
  await expect(pathInput).toHaveValue(name);
  await cancelButton.click();
  await expect(modal).toHaveCount(0);
  await expect(workbench.viewInput(MAIN, name)).toBeFocused();
  await expect(workbench.tabs(MAIN)).toHaveText([name]);

  await page.keyboard.press("Control+s");
  await expect(pathInput).toBeFocused();
  // The name is selected, so typing replaces it. The directories are those in the worktree.
  await page.keyboard.type("sou");
  await expect(pathOptions).toHaveText(["source/"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(pathInput).toHaveValue("source/");
  await expect(pathOptions).toHaveText(["source/deep/"]);
  await page.keyboard.type("new/a.ts");
  await page.keyboard.press("Enter");
  await expect(workbench.tabs(MAIN)).toHaveText(["a.ts"]);
  await expect(other.tabs(MAIN)).toHaveText(["a.ts"]);
  await expect(modal).toHaveCount(0);
  await expect(workbench.unsavedMarks(MAIN)).toHaveCount(0);
  const file = join(repository, "source/new/a.ts");
  expect(readFileSync(file, "utf8")).toBe("const a = 1;");

  // It goes on where it was, and what was typed can still be undone.
  await expect(workbench.viewInput(MAIN, "a.ts")).toBeFocused();
  await page.keyboard.type(" // b");
  await expect.poll(() => readFileSync(file, "utf8")).toBe("const a = 1; // b");
  await expect(other.view(MAIN).locator(".view-lines")).toHaveText("const a = 1; // b");
  for (let count = 0; count < 5; count++) await page.keyboard.press("Control+z");
  await expect.poll(() => readFileSync(file, "utf8")).toBe("");
  await page.reload();
  await expect(workbench.tabs(MAIN)).toHaveText(["a.ts"]);
});

test("a buffer is not saved in the place of something else, or out of the worktree", async ({
  page,
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "taken"), "before");
  const name = await workbench.addBuffer();
  await page.keyboard.press("Control+s");
  const { modal, pathInput, saveButton } = workbench.saveBuffer();
  for (const [path, problem] of [
    ["taken", "There is already something with the name 'taken'"],
    ["../out", "'../out' is not the path of a file in the worktree"],
    [" ", "Enter a path"],
  ] as const) {
    await pathInput.fill(path);
    await saveButton.click();
    await expect(pathInput).toHaveAccessibleDescription(problem);
    await expect(pathInput).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(workbench.tabs(MAIN)).toHaveText([name]);
  expect(readFileSync(join(repository, "taken"), "utf8")).toBe("before");
});

test("a buffer can have another name, which it is saved with", async ({ page, repository, workbench }) => {
  const name = await workbench.addBuffer();
  await workbench.tabs(MAIN).nth(0).dblclick();
  const input = workbench.tabNameInput(MAIN);
  await expect(input).toHaveValue(name);
  await input.fill(" ");
  await input.press("Enter");
  await expect(workbench.tabs(MAIN)).toHaveText([name]);
  await workbench.renameTab(MAIN, 0, "notes.md");
  await page.reload();
  await expect(workbench.tabs(MAIN)).toHaveText(["notes.md"]);
  await workbench.viewInput(MAIN, "notes.md").focus();
  await page.keyboard.press("Control+s");
  const { modal, pathInput } = workbench.saveBuffer();
  await expect(pathInput).toHaveValue("notes.md");
  await pathInput.press("Enter");
  await expect(modal).toHaveCount(0);
  await expect(workbench.unsavedMarks(MAIN)).toHaveCount(0);
  expect(readFileSync(join(repository, "notes.md"), "utf8")).toBe("");
});

test("the tab of a buffer only closes once it is saved or deleted", async ({
  page,
  repository,
  workbench,
}) => {
  const before = readdirSync(repository);
  const tabs = workbench.tabs(MAIN);
  const name = await workbench.addBuffer();
  await page.keyboard.type("text");
  const modal = workbench.closeTabModal(name);
  const button = (label: string) => modal.getByRole("button", { name: label });
  const { modal: saveModal, pathInput, cancelButton } = workbench.saveBuffer();

  await tabs.nth(0).click({ button: "middle" });
  await expect(modal).toContainText("This buffer is not saved");
  await button("Cancel").click();
  await expect(modal).toHaveCount(0);
  await expect(tabs).toHaveText([name]);

  await tabs.nth(0).click({ button: "middle" });
  await button("Save").click();
  await expect(pathInput).toBeFocused();
  await expect(modal).toHaveCount(0);
  await expect(pathInput).toBeFocused();
  await cancelButton.click();
  await expect(saveModal).toHaveCount(0);
  await expect(tabs).toHaveText([name]);
  await expect(workbench.viewInput(MAIN, name)).toBeFocused();

  await tabs.nth(0).click({ button: "middle" });
  await button("Save").click();
  await expect(pathInput).toBeFocused();
  await page.keyboard.type("saved.txt");
  await page.keyboard.press("Enter");
  await expect(tabs).toHaveCount(0);
  await expect(saveModal).toHaveCount(0);
  await expect(workbench.newTabButton(MAIN)).toBeFocused();
  expect(readFileSync(join(repository, "saved.txt"), "utf8")).toBe("text");

  const second = await workbench.addBuffer();
  await page.keyboard.type("text");
  await tabs.nth(0).click({ button: "middle" });
  await workbench.closeTabModal(second).getByRole("button", { name: "Delete" }).click();
  await expect(tabs).toHaveCount(0);
  await page.reload();
  await expect(workbench.newTabButton(MAIN)).toBeVisible();
  await expect(tabs).toHaveCount(0);
  expect(readdirSync(repository).sort()).toEqual([...before, "saved.txt"].sort());
});

test("a buffer without a text closes right away, also after its text is deleted", async ({
  page,
  workbench,
}) => {
  const tabs = workbench.tabs(MAIN);
  await workbench.addBuffer();
  await tabs.nth(0).click({ button: "middle" });
  await expect(tabs).toHaveCount(0);
  await expect(workbench.newTabButton(MAIN)).toBeFocused();

  await workbench.addBuffer();
  await page.keyboard.type("a");
  await page.keyboard.press("Backspace");
  // Also when it has not shown in this window yet.
  await workbench.addBuffer();
  await page.reload();
  await expect(tabs).toHaveCount(2);
  const { closeAll } = await workbench.openTabMenu(MAIN, 0);
  await closeAll.click();
  await expect(tabs).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // It does not hold up its session either.
  await workbench.addSession("other");
  await workbench.addBuffer();
  await (await workbench.openSessionMenu(1)).close.click();
  await expect(workbench.sessions()).toHaveText(["main"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("closing all tabs asks about each buffer, and goes on after one is saved", async ({
  page,
  repository,
  workbench,
}) => {
  const tabs = workbench.tabs(MAIN);
  for (const name of ["one", "two", "three"]) {
    await workbench.addBuffer();
    await page.keyboard.type(name);
    await workbench.renameTab(MAIN, (await tabs.count()) - 1, name);
  }
  await workbench.addFile("file");
  const { closeAll } = await workbench.openTabMenu(MAIN, 0);
  await closeAll.click();
  await expect(tabs).toHaveText(["one", "two", "three"]);
  await workbench.closeTabModal("one").getByRole("button", { name: "Save" }).click();
  const { pathInput } = workbench.saveBuffer();
  await expect(pathInput).toHaveValue("one");
  await pathInput.press("Enter");
  await expect(tabs).toHaveText(["two", "three"]);
  await workbench.closeTabModal("two").getByRole("button", { name: "Delete" }).click();
  await expect(tabs).toHaveText(["three"]);
  await workbench.closeTabModal("three").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tabs).toHaveText(["three"]);
  expect(readFileSync(join(repository, "one"), "utf8")).toBe("one");
  expect(existsSync(join(repository, "two"))).toBe(false);
});

test("the question where to save a buffer goes away when another window deletes it", async ({
  context,
  page,
  workbench,
}) => {
  const name = await workbench.addBuffer();
  await page.keyboard.type("text");
  const other = new Workbench(await context.newPage());
  await other.open();
  await page.keyboard.press("Control+s");
  await expect(workbench.saveBuffer().modal).toBeVisible();
  await other.tabs(MAIN).nth(0).click({ button: "middle" });
  await other.closeTabModal(name).getByRole("button", { name: "Delete" }).click();
  await expect(workbench.saveBuffer().modal).toHaveCount(0);
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
});

test("a session with a text or a program that would be lost only closes after one modal has them all", async ({
  page,
  workbench,
}) => {
  await workbench.addSession("other");
  await workbench.focusFirstTerminal();
  await page.keyboard.type("sleep 60\n");
  await expect(workbench.tabs("Bottom panel")).toHaveText(["sleep"]);
  await workbench.addTerminal();
  await page.keyboard.type("sleep 60\n");
  await expect(workbench.tabs("Bottom panel")).toHaveText(["sleep", "sleep"]);
  await workbench.renameTab("Bottom panel", 1, "server");
  // Nothing runs in this one, and there is a buffer without a text.
  await workbench.addTerminal();
  const first = await workbench.addBuffer();
  await page.keyboard.type("text");
  await workbench.addBuffer();
  await page.keyboard.type("text");
  await workbench.renameTab(MAIN, 1, "mine");
  await workbench.addBuffer();

  const modal = page.getByRole("dialog", { name: "Close session other?" });
  // Also when another session shows.
  await workbench.sessions().nth(0).click();
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await (await workbench.openSessionMenu(1)).close.click();
  const items = (label: string) => modal.getByRole("list", { name: label }).getByRole("listitem");
  await expect(items("Terminals")).toHaveText(["sleep", "server (sleep)"]);
  await expect(items("Buffers")).toHaveText([first, "mine"]);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toHaveCount(0);
  await expect(workbench.sessions()).toHaveCount(2);

  await (await workbench.openSessionMenu(1)).close.click();
  await modal.getByRole("button", { name: "Close session" }).click();
  await expect(modal).toHaveCount(0);
  await expect(workbench.sessions()).toHaveText(["main"]);
});
