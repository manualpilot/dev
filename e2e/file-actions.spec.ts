import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { git } from "../packages/server/src/test-repository.ts";
import { expect, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";
const TOP = ["docs", "src", "README.md"];
const WITH_SRC = ["docs", "src", "web", "index.ts", "README.md"];

test.beforeEach(async ({ repository, workbench }) => {
  const files = {
    "src/web/app.tsx": "app",
    "src/index.ts": "index",
    "docs/a b.md": "a",
    "README.md": "Read me",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repository, file)), { recursive: true });
    writeFileSync(join(repository, file), text);
  }
  git(repository, "add", ".");
  git(repository, "commit", "--message=Files");
  await workbench.open();
  await expect(workbench.panel("Left panel").locator(".worktree-label")).toHaveText(TOP);
});

/** The files that show, from top to bottom. */
function rows(page: Page) {
  return page.locator(".worktree-label");
}

/** A file or directory in the worktree, by its path, which has a / at the end for a directory. */
function row(page: Page, path: string) {
  return page.locator(`.worktree-label[data-value="${path}"]`);
}

/** Opens directories, one after the other. */
async function openDirectories(page: Page, ...paths: string[]) {
  for (const path of paths) {
    await row(page, path).click();
    await expect(item(page, path)).toHaveAttribute("aria-expanded", "true");
  }
}

/** What has the focus in the tree. */
function item(page: Page, path: string) {
  return page.locator(`[role="treeitem"][data-value="${path}"]`);
}

/** The room below the files, which is for the worktree itself. */
async function findSpace(page: Page) {
  const box = await page.locator(".worktree").boundingBox();
  if (!box) throw new Error("the files are not visible");
  return { x: box.x + box.width / 2, y: box.y + box.height - 10 };
}

/** The item of a context menu that is open, by the name of what that is for. */
function menuItem(page: Page, name: string, label: string) {
  return page.getByRole("menu", { name, exact: true }).getByRole("menuitem", { name: label, exact: true });
}

/** Picks something in the context menu of a file or directory. */
async function pick(page: Page, path: string, label: string) {
  await row(page, path).click({ button: "right" });
  await menuItem(page, toName(path), label).click();
}

function toName(path: string) {
  return path.replace(/\/$/, "").replace(/.*\//, "");
}

function nameInput(page: Page) {
  return page.getByRole("tree").getByRole("textbox", { name: "File name" });
}

/** What the editor shows of a file. */
function text(page: Page, name: string) {
  return page
    .locator(".monaco-editor")
    .filter({ has: page.getByRole("textbox", { name, exact: true }) })
    .locator(".view-lines");
}

/** Presses the mouse on a file or directory, and moves it to a place. The caller releases it. */
async function drag(page: Page, path: string, to: string | { x: number; y: number }) {
  await row(page, path).hover();
  await page.mouse.down();
  if (typeof to === "string") {
    const box = await row(page, to).boundingBox();
    if (!box) throw new Error(`${to} is not visible`);
    to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  await page.mouse.move(to.x, to.y, { steps: 5 });
}

/** The paths of the directories that show as the place where a dragged file would go. */
async function dropTargets(page: Page) {
  return page
    .locator("[data-drop]")
    .evaluateAll((elements) => elements.map((element) => (element as HTMLElement).dataset.value ?? ""));
}

test("a file or directory has a context menu, and so does the room below them", async ({ page }) => {
  await row(page, "README.md").click({ button: "right" });
  const items = (name: string) => page.getByRole("menu", { name, exact: true }).getByRole("menuitem");
  await expect(items("README.md")).toHaveText(["Cut", "Copy", "Paste", "Rename", "Delete"]);
  await expect(menuItem(page, "README.md", "Paste")).toBeDisabled();
  // A click with the right button opens nothing else, and one on another file opens the menu for that.
  await expect(page.getByRole("main").getByRole("tab")).toHaveCount(0);
  await row(page, "src/").click({ button: "right" });
  await expect(items("src")).toHaveText(["Cut", "Copy", "Paste", "Rename", "Delete"]);
  await expect(page.getByRole("menu")).toHaveCount(1);
  await expect(rows(page)).toHaveText(TOP);

  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(item(page, "src/")).toBeFocused();
  const { x, y } = await findSpace(page);
  await page.mouse.click(x, y, { button: "right" });
  await expect(items("Worktree")).toHaveText(["Paste"]);
  await expect(items("Worktree")).toBeDisabled();
});

test("the keyboard opens the context menu too, and goes on from the same file after it", async ({ page }) => {
  await item(page, "docs/").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu", { name: "src", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menuItem(page, "src", "Cut")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(item(page, "src/")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "README.md")).toBeFocused();
});

test("a file is renamed in place, and its tab goes along with what was typed", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  await row(page, "README.md").click();
  await openDirectories(page, "src/");
  await row(page, "src/index.ts").click();
  await expect(text(page, "index.ts")).toHaveText("index");
  await text(page, "index.ts").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("!");

  await pick(page, "src/index.ts", "Rename");
  await expect(nameInput(page)).toBeFocused();
  await expect(nameInput(page)).toHaveValue("index.ts");
  // The tree has these keys too.
  await page.keyboard.type("z  b");
  for (let count = 0; count < 2; count++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Backspace");
  await expect(nameInput(page)).toHaveValue("z b.ts");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveText(WITH_SRC.with(3, "z b.ts"));
  await expect(nameInput(page)).toHaveCount(0);
  await expect(item(page, "src/z b.ts")).toBeFocused();
  expect(readdirSync(join(repository, "src")).sort()).toEqual(["web", "z b.ts"]);
  expect(readFileSync(join(repository, "src/z b.ts"), "utf8")).toBe("index!");
  await expect(workbench.tabs(MAIN)).toHaveText(["README.md", "z b.ts"]);
  await expect(text(page, "z b.ts")).toHaveText("index!");

  // It is the same file as before, so that this can still be undone.
  await text(page, "z b.ts").click();
  await page.keyboard.press("Control+z");
  await expect(text(page, "z b.ts")).toHaveText("index");
  const other = await context.newPage();
  await new Workbench(other).open();
  await expect(text(other, "z b.ts")).toHaveText("index");
});

test("the extension of a file is not selected when it is renamed, in the tree and on its tab", async ({
  page,
  repository,
  workbench,
}) => {
  for (const name of ["app.test.ts", ".env", "LICENSE"]) writeFileSync(join(repository, name), "");
  mkdirSync(join(repository, "v1.2"));
  const selected = (input: Locator) =>
    input.evaluate(({ value, selectionStart, selectionEnd }: HTMLInputElement) =>
      value.slice(selectionStart ?? 0, selectionEnd ?? 0),
    );
  for (const [path, name] of [
    ["app.test.ts", "app.test"],
    [".env", ".env"],
    ["LICENSE", "LICENSE"],
    ["v1.2/", "v1.2"],
  ] as const) {
    await pick(page, path, "Rename");
    await expect(nameInput(page)).toBeFocused();
    expect(await selected(nameInput(page))).toBe(name);
    await page.keyboard.press("Escape");
  }

  await row(page, "app.test.ts").click();
  await workbench.tabs(MAIN).nth(0).dblclick();
  await expect(workbench.tabNameInput(MAIN)).toBeFocused();
  expect(await selected(workbench.tabNameInput(MAIN))).toBe("app.test");
  await page.keyboard.type("b");
  await page.keyboard.press("Enter");
  await expect(workbench.tabs(MAIN)).toHaveText(["b.ts"]);
  await expect(row(page, "b.ts")).toBeVisible();

  // The name of a terminal has no extension.
  const panel = "Bottom panel";
  await workbench.addTab(panel, 1);
  await workbench.tabs(panel).nth(0).dblclick();
  await workbench.tabNameInput(panel).fill("a.b");
  await page.keyboard.press("Enter");
  await workbench.tabs(panel).nth(0).dblclick();
  await expect(workbench.tabNameInput(panel)).toBeFocused();
  expect(await selected(workbench.tabNameInput(panel))).toBe("a.b");
});

test("a name that is not saved leaves the file as it is", async ({ page, repository }) => {
  await pick(page, "README.md", "Rename");
  await page.keyboard.type("other");
  await page.keyboard.press("Escape");
  await expect(rows(page)).toHaveText(TOP);
  await expect(item(page, "README.md")).toBeFocused();

  await pick(page, "README.md", "Rename");
  for (const name of ["src", "src/a", "..", ".git"]) {
    await nameInput(page).fill(name);
    await page.keyboard.press("Enter");
    await expect(nameInput(page)).toHaveAttribute("aria-invalid", "true");
    await expect(nameInput(page)).toBeEditable();
  }
  // A click somewhere else saves it.
  await nameInput(page).fill("b.md");
  await row(page, "src/").click();
  await expect(rows(page)).toHaveText(["docs", "src", "web", "index.ts", "b.md"]);
  await expect(item(page, "src/")).toBeFocused();
  expect(readFileSync(join(repository, "b.md"), "utf8")).toBe("Read me");
});

test("a click with the right button saves a name too, and the menu is for what is there then", async ({
  page,
  repository,
}) => {
  await openDirectories(page, "src/");
  await pick(page, "src/", "Rename");
  await page.keyboard.type("lib");
  await row(page, "src/index.ts").click({ button: "right" });
  await expect(rows(page)).toHaveText(["docs", "lib", "web", "index.ts", "README.md"]);
  await menuItem(page, "index.ts", "Rename").click();
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveText(["docs", "lib", "web", "a.ts", "README.md"]);
  expect(readFileSync(join(repository, "lib/a.ts"), "utf8")).toBe("index");
});

test("a renamed directory stays open, and the tabs for what is in it stay where they are", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  await openDirectories(page, "src/", "src/web/");
  for (const path of ["src/web/app.tsx", "README.md", "src/index.ts"]) await row(page, path).click();
  await workbench.tabs(MAIN).nth(0).click();
  await expect(text(page, "app.tsx")).toHaveText("app");
  await text(page, "app.tsx").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("!");
  const other = await context.newPage();
  await new Workbench(other).open();
  await expect(text(other, "app.tsx")).toHaveText("app!");

  await pick(page, "src/", "Rename");
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  const shown = ["a", "web", "app.tsx", "index.ts", "docs", "README.md"];
  for (const window of [page, other]) {
    await expect(rows(window)).toHaveText(shown);
    await expect(new Workbench(window).tabs(MAIN)).toHaveText(["app.tsx", "README.md", "index.ts"]);
    await expect(row(window, "a/web/app.tsx")).toHaveAttribute("data-selected", "true");
    await expect(text(window, "app.tsx")).toHaveText("app!");
  }
  await expect(item(page, "a/")).toBeFocused();
  expect(existsSync(join(repository, "src"))).toBe(false);

  await text(other, "app.tsx").click();
  await other.keyboard.press("Control+End");
  await other.keyboard.type("?");
  await expect(text(page, "app.tsx")).toHaveText("app!?");
  await expect.poll(() => readFileSync(join(repository, "a/web/app.tsx"), "utf8")).toBe("app!?");
  await workbench.tabs(MAIN).nth(2).click();
  await expect(text(page, "index.ts")).toHaveText("index");
});

test("a file or directory is only deleted after it is confirmed, and its tabs close", async ({
  page,
  repository,
  workbench,
}) => {
  await openDirectories(page, "src/", "src/web/");
  for (const path of ["README.md", "src/index.ts", "src/web/app.tsx"]) await row(page, path).click();
  await expect(text(page, "app.tsx")).toHaveText("app");
  const modal = page.getByRole("dialog", { name: "Delete src?" });
  await pick(page, "src/", "Delete");
  await expect(modal.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(modal).toHaveCount(0);
  await expect(item(page, "src/")).toBeFocused();
  expect(existsSync(join(repository, "src"))).toBe(true);

  await pick(page, "src/", "Delete");
  await modal.getByRole("button", { name: "Delete" }).click();
  await expect(modal).toHaveCount(0);
  await expect(rows(page)).toHaveText(["docs", "README.md"]);
  await expect(item(page, "README.md")).toBeFocused();
  await expect(workbench.tabs(MAIN)).toHaveText(["README.md"]);
  await expect(text(page, "README.md")).toHaveText("Read me");
  expect(existsSync(join(repository, "src"))).toBe(false);

  // Another one with this name starts closed, and the last one leaves the focus to the one before it.
  mkdirSync(join(repository, "src"));
  await expect(rows(page)).toHaveText(TOP);
  await expect(item(page, "src/")).toHaveAttribute("aria-expanded", "false");
  await pick(page, "README.md", "Delete");
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(rows(page)).toHaveText(["docs", "src"]);
  await expect(item(page, "src/")).toBeFocused();
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
});

test("a copy goes to a directory, or next to the file with a name of its own", async ({
  page,
  repository,
  workbench,
}) => {
  await pick(page, "README.md", "Copy");
  await pick(page, "README.md", "Paste");
  await expect(rows(page)).toHaveText(["docs", "src", "README copy.md", "README.md"]);
  // A directory opens to show what is new in it.
  await pick(page, "docs/", "Paste");
  await expect(rows(page)).toHaveText(["docs", "a b.md", "README.md", "src", "README copy.md", "README.md"]);
  expect(readFileSync(join(repository, "docs/README.md"), "utf8")).toBe("Read me");
  // On a file it goes next to that.
  await pick(page, "docs/a b.md", "Paste");
  await expect(row(page, "docs/README copy.md")).toBeVisible();
  await expect(workbench.tabs(MAIN)).toHaveCount(0);

  await pick(page, "src/", "Copy");
  await pick(page, "src/", "Paste");
  await expect(row(page, "src copy/")).toBeVisible();
  expect(readFileSync(join(repository, "src copy/web/app.tsx"), "utf8")).toBe("app");
  // It cannot go into itself.
  await openDirectories(page, "src/");
  await row(page, "src/web/").click({ button: "right" });
  await expect(menuItem(page, "web", "Paste")).toBeDisabled();
});

test("a copy has what was just typed", async ({ page, repository }) => {
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  await text(page, "README.md").click();
  await page.keyboard.press("Control+End");
  await pick(page, "README.md", "Copy");
  await text(page, "README.md").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("!");
  await pick(page, "docs/", "Paste");
  await expect(row(page, "docs/README.md")).toBeVisible();
  expect(readFileSync(join(repository, "docs/README.md"), "utf8")).toBe("Read me!");
});

test("what is cut is dim until it is pasted, which moves it", async ({ page, repository, workbench }) => {
  const opacity = (path: string) =>
    row(page, path)
      .locator("img")
      .evaluate((icon) => getComputedStyle(icon).opacity);
  await openDirectories(page, "src/", "src/web/");
  await row(page, "src/web/app.tsx").click();
  await expect(text(page, "app.tsx")).toHaveText("app");
  await pick(page, "src/web/", "Cut");
  for (const path of ["src/web/", "src/web/app.tsx"]) expect(await opacity(path)).toBe("0.5");
  expect(await opacity("src/index.ts")).toBe("1");
  expect(existsSync(join(repository, "src/web"))).toBe(true);
  // It is there already.
  for (const path of ["src/", "src/web/", "src/web/app.tsx"]) {
    await row(page, path).click({ button: "right" });
    await expect(menuItem(page, toName(path), "Paste")).toBeDisabled();
    await page.keyboard.press("Escape");
  }

  // The panel can show something else in between.
  await workbench.icon("Left panel", 2).click();
  await expect(rows(page)).toHaveCount(0);
  await workbench.icon("Left panel", 1).click();
  const { x, y } = await findSpace(page);
  await page.mouse.click(x, y, { button: "right" });
  await menuItem(page, "Worktree", "Paste").click();
  await expect(rows(page)).toHaveText(["docs", "src", "index.ts", "web", "app.tsx", "README.md"]);
  expect(await opacity("web/")).toBe("1");
  expect(readFileSync(join(repository, "web/app.tsx"), "utf8")).toBe("app");
  expect(readdirSync(join(repository, "src"))).toEqual(["index.ts"]);
  await expect(workbench.tabs(MAIN)).toHaveText(["app.tsx"]);
  await expect(text(page, "app.tsx")).toHaveText("app");
  await row(page, "docs/").click({ button: "right" });
  await expect(menuItem(page, "docs", "Paste")).toBeDisabled();
});

test("a file or directory can be dragged to another directory, or to the top of the worktree", async ({
  page,
  repository,
  workbench,
}) => {
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  await drag(page, "README.md", "docs/");
  expect(await dropTargets(page)).toEqual(["docs/"]);
  await page.mouse.up();
  await expect(rows(page)).toHaveText(["docs", "a b.md", "README.md", "src"]);
  expect(await dropTargets(page)).toEqual([]);
  expect(readFileSync(join(repository, "docs/README.md"), "utf8")).toBe("Read me");
  await expect(workbench.tabs(MAIN)).toHaveText(["README.md"]);
  await expect(row(page, "docs/README.md")).toHaveAttribute("data-selected", "true");
  await expect(text(page, "README.md")).toHaveText("Read me");

  // On a file it goes to the directory that this is in.
  await openDirectories(page, "src/");
  await drag(page, "src/web/", "docs/a b.md");
  expect(await dropTargets(page)).toEqual(["docs/"]);
  await page.mouse.up();
  await expect(rows(page)).toHaveText(["docs", "web", "a b.md", "README.md", "src", "index.ts"]);
  await expect(item(page, "docs/web/")).toBeFocused();
  expect(readFileSync(join(repository, "docs/web/app.tsx"), "utf8")).toBe("app");

  await drag(page, "docs/web/", await findSpace(page));
  expect(await dropTargets(page)).toEqual([""]);
  await page.mouse.up();
  await expect(rows(page)).toHaveText(["docs", "a b.md", "README.md", "src", "index.ts", "web"]);
  expect(readdirSync(repository).sort()).toEqual([".git", "docs", "src", "web"]);
});

test("nothing happens to what is dragged to where it cannot go", async ({ page, repository, workbench }) => {
  await openDirectories(page, "src/", "src/web/");
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  const shown = ["docs", "src", "web", "app.tsx", "index.ts", "README.md"];
  for (const [path, to] of [
    ["src/", "src/web/"],
    ["src/", "src/web/app.tsx"],
    ["src/web/", "src/index.ts"],
    ["docs/", "README.md"],
  ] as const) {
    await drag(page, path, to);
    expect(await dropTargets(page)).toEqual([]);
    await page.mouse.up();
  }
  // The editor does not take it for a text.
  const editor = await text(page, "README.md").boundingBox();
  if (!editor) throw new Error("the editor is not visible");
  await drag(page, "docs/", { x: editor.x + 20, y: editor.y + 10 });
  await page.mouse.up();
  // It is over once the pointer leaves the files.
  await drag(page, "docs/", "src/");
  expect(await dropTargets(page)).toEqual(["src/"]);
  await page.keyboard.press("Escape");
  await expect.poll(() => dropTargets(page)).toEqual([]);
  await page.mouse.up();

  await expect(rows(page)).toHaveText(shown);
  await expect(text(page, "README.md")).toHaveText("Read me");
  await expect(workbench.unsavedMarks(MAIN)).toHaveCount(0);
  expect(readdirSync(repository).sort()).toEqual([".git", "README.md", "docs", "src"]);
});

test("nothing takes the place of something else, and a modal says why", async ({ page, repository }) => {
  writeFileSync(join(repository, "docs/README.md"), "Other");
  await drag(page, "README.md", "docs/");
  await page.mouse.up();
  const modal = page.getByRole("dialog", { name: "Could not move README.md" });
  await expect(modal).toContainText("There is already something with the name 'README.md'");
  await modal.getByRole("button", { name: "Close" }).click();
  await expect(modal).toHaveCount(0);

  await pick(page, "README.md", "Cut");
  await pick(page, "docs/", "Paste");
  await expect(modal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(rows(page)).toHaveText(TOP);
  expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("Read me");
  expect(readFileSync(join(repository, "docs/README.md"), "utf8")).toBe("Other");
});
