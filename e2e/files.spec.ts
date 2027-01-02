import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { git } from "../packages/server/src/test-repository.ts";
import { controlConnection, expect, SHELL, test, Workbench } from "./fixtures.ts";

const LONG = Array.from({ length: 300 }, (_, index) => `line ${index + 1}`).join("\n");

test.beforeEach(async ({ repository, workbench }) => {
  const files = {
    "src/app.ts": "const double = (a: number) => a > 1;",
    "docs/a, b?.md": "# Title",
    "long.txt": LONG,
    "README.md": "Read me",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repository, file)), { recursive: true });
    writeFileSync(join(repository, file), text);
  }
  git(repository, "add", ".");
  git(repository, "commit", "--message=Files");
  await workbench.open();
});

/** A file or directory in the worktree, by its name. */
function row(page: Page, name: string) {
  return page.locator(".worktree-label").filter({ has: page.getByText(name, { exact: true }) });
}

/** What the editor shows of a file. */
function text(page: Page, name: string) {
  return editor(page, name).locator(".view-lines");
}

function editor(page: Page, name: string) {
  return page.locator(".monaco-editor").filter({ has: page.getByRole("textbox", { name, exact: true }) });
}

test("the tab of a file has the icon for what it is, wherever it goes", async ({ page, workbench }) => {
  /** Expects the files in a part of the page to have these icons, and all of them to be there. */
  const expectIcons = async (place: Locator, names: string[]) => {
    const read = () =>
      place
        .locator("img")
        .evaluateAll((images: HTMLImageElement[]) =>
          images.map((image) => (image.naturalWidth > 0 ? image.src.replace(/.*\//, "") : "")),
        );
    await expect.poll(read).toEqual(names);
  };
  await row(page, "README.md").click();
  await workbench.addFile("AGENTS.md");
  await workbench.addFile("other");
  await workbench.addBuffer();
  const tabs = workbench.tabs("Main section");
  const others = ["default_file", "default_file"];
  await expectIcons(tabs, ["file_type_markdown", "file_type_light_agents", ...others]);
  await page.emulateMedia({ colorScheme: "dark" });
  await expectIcons(tabs, ["file_type_markdown", "file_type_agents", ...others]);

  // A new name can come with another icon.
  await workbench.renameTab("Main section", 2, "other.ts");
  await expectIcons(tabs.nth(2), ["file_type_typescript"]);

  await workbench.hoverTab("Main section", 2, 400, 200);
  await expectIcons(workbench.hovering("other.ts").title, ["file_type_typescript"]);
  await expectIcons(workbench.hoveringItems(), ["file_type_typescript"]);
  await workbench.dragTabToIcon(["Main section", 0], ["right", 0]);
  await page.mouse.up();
  await expectIcons(workbench.icons("right"), ["file_type_markdown"]);

  // The button of the view that shows is dark on a light page.
  await page.emulateMedia({ colorScheme: "light" });
  await expectIcons(tabs.nth(0), ["file_type_light_agents"]);
  await workbench.dragTabToIcon(["Main section", 0], ["right", 0]);
  await page.mouse.up();
  await expectIcons(workbench.icons("right"), ["file_type_agents", "file_type_markdown"]);
});

test("a click on a file opens it in the main section, and another click goes back to its tab", async ({
  page,
  workbench,
}) => {
  const tabs = workbench.tabs("Main section");
  await workbench.addTab("Main section", 1);
  await row(page, "README.md").click();
  await expect(tabs).toHaveText(["file-1", "README.md"]);
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(text(page, "README.md")).toHaveText("Read me");
  // The focus stays, so that the arrow keys go on from there.
  const item = page.locator('[role="treeitem"][data-value="README.md"]');
  await expect(item).toBeFocused();
  await expect(item).toHaveAttribute("aria-selected", "true");

  await row(page, "docs").click();
  await row(page, "a, b?.md").click();
  await expect(tabs).toHaveText(["file-1", "README.md", "a, b?.md"]);
  await expect(text(page, "a, b?.md")).toHaveText("# Title");
  await expect(item).toHaveAttribute("aria-selected", "false");

  await row(page, "README.md").click();
  await expect(tabs).toHaveCount(3);
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(text(page, "README.md")).toHaveText("Read me");

  await page.getByRole("button", { name: "Close README.md" }).click();
  await expect(tabs).toHaveText(["file-1", "a, b?.md"]);
  await row(page, "README.md").click();
  await expect(tabs).toHaveText(["file-1", "a, b?.md", "README.md"]);
});

test("the path of a file from the worktree is above its text", async ({ page, workbench }) => {
  const path = workbench.view("Main section").locator(".text-page-bar [title]");
  await row(page, "README.md").click();
  await expect(path).toHaveText("README.md");
  await row(page, "src").click();
  await row(page, "app.ts").click();
  await expect(path).toHaveText("src/app.ts");
  await expect(text(page, "app.ts")).toBeVisible();
  const [bar, view] = [await path.boundingBox(), await editor(page, "app.ts").boundingBox()];
  if (!bar || !view) throw new Error("the path or the editor is not visible");
  expect(view.y).toBeGreaterThanOrEqual(bar.y + bar.height);
});

test("a click on the path of a file shows it in the worktree, also if that is closed or not in view", async ({
  page,
  repository,
  workbench,
}) => {
  for (let index = 0; index < 60; index++) writeFileSync(join(repository, "src", `a${index}.ts`), "");
  const { label } = workbench.textBar("Main section");
  const item = page.locator('[role="treeitem"][data-value="src/app.ts"]');
  const expectShown = async () => {
    await expect(workbench.panel("Left panel")).toContainText("Worktree");
    await expect(item).toBeFocused();
    await expect(item).toBeInViewport();
    await expect(item).toHaveAttribute("aria-selected", "true");
  };
  await row(page, "src").click();
  await row(page, "app.ts").click();
  await expect(text(page, "app.ts")).toBeVisible();

  await row(page, "src").click();
  await expect(item).toHaveCount(0);
  await label.click();
  await expectShown();

  await workbench.closeButton("Left panel").click();
  await expect(workbench.panel("Left panel")).toBeHidden();
  await label.click();
  await expectShown();

  await row(page, "src").click();
  await workbench.bringOtherIcon("Left panel");
  await expect(page.locator(".worktree-label")).toHaveCount(0);
  await label.click();
  await expectShown();
  await expect(workbench.tabs("Main section")).toHaveText(["app.ts"]);
});

test("a click on the path of a file in the bottom panel marks it in the worktree, next to the selected one", async ({
  page,
  workbench,
}) => {
  await row(page, "src").click();
  await row(page, "app.ts").click();
  await workbench.dragTabOver("Main section", 0, 0);
  await page.mouse.up();
  await expect(workbench.tabs("Bottom panel")).toHaveText(["app.ts", SHELL]);
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toBeVisible();

  await workbench.textBar("Bottom panel").label.click();
  await expect(page.locator('[role="treeitem"][data-value="src/app.ts"]')).toBeFocused();
  await expect(row(page, "app.ts")).toHaveCSS("outline-style", "solid");
  await expect(page.locator('[role="treeitem"][aria-selected="true"]')).toHaveText("README.md");
  await expect(workbench.tabs("Bottom panel")).toHaveText(["app.ts", SHELL]);
});

test("a file that is gone does not take the focus when it comes back after a click on its path", async ({
  page,
  repository,
  workbench,
}) => {
  await row(page, "src").click();
  await row(page, "app.ts").click();
  await expect(text(page, "app.ts")).toBeVisible();
  unlinkSync(join(repository, "src/app.ts"));
  await expect(row(page, "app.ts")).toHaveCount(0);
  const { label } = workbench.textBar("Main section");
  await label.click();
  await expect(label).toBeFocused();
  writeFileSync(join(repository, "src/app.ts"), "");
  await expect(row(page, "app.ts")).toBeVisible();
  await expect(label).toBeFocused();
});

test("Enter opens a file or directory, and the arrow keys do not open a file", async ({
  page,
  workbench,
}) => {
  await page.locator('[role="treeitem"][data-value="docs/"]').focus();
  await page.keyboard.press("Enter");
  await expect(row(page, "a, b?.md")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(page.locator('[role="treeitem"][data-value="docs/a, b?.md"]')).toBeFocused();
  await expect(workbench.tabs("Main section")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(workbench.tabs("Main section")).toHaveText(["a, b?.md"]);
});

test("code has colors, also on a dark page, and nothing for that comes from another site", async ({
  page,
}) => {
  const origin = new URL(page.url()).origin;
  const others: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["data:", "blob:"].includes(url.protocol) && url.origin !== origin) others.push(url.href);
  });
  await row(page, "src").click();
  await row(page, "app.ts").click();
  const color = (word: string) =>
    text(page, "app.ts")
      .locator("span span")
      .getByText(word, { exact: true })
      .first()
      .evaluate((element) => getComputedStyle(element).color);
  await expect.poll(() => color("const")).toBe("rgb(0, 0, 255)");
  // The editor would take this for a bracket that is not closed.
  await expect(text(page, "app.ts").locator(".unexpected-closing-bracket")).toHaveCount(0);
  await expect(editor(page, "app.ts")).toHaveCSS("background-color", "rgb(255, 255, 255)");

  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => color("const")).toBe("rgb(86, 156, 214)");
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await expect(editor(page, "app.ts")).toHaveCSS("background-color", background);
  expect(others).toEqual([]);
});

test("the context menu of the editor has the colors of the page", async ({ page }) => {
  await row(page, "README.md").click();
  const menu = page.locator(".monaco-menu-container > .monaco-scrollable-element");
  const openMenu = async () => {
    await text(page, "README.md").click({ button: "right" });
    await expect(menu.getByRole("menuitem", { name: "Cut" })).toBeVisible();
  };
  await openMenu();
  await expect(menu).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await page.emulateMedia({ colorScheme: "dark" });
  await openMenu();
  await expect(menu).toHaveCSS("background-color", "rgb(37, 37, 38)");
});

/** Puts the cursor at the end of the file. */
async function goToEnd(page: Page, name: string) {
  await text(page, name).click();
  await page.keyboard.press("Control+End");
}

test("the arrow keys move the cursor in the text right after a click on its tab", async ({
  page,
  workbench,
}) => {
  await row(page, "README.md").click();
  await row(page, "long.txt").click();
  const tabs = workbench.tabs(MAIN);
  await tabs.nth(0).click();
  await expect(workbench.viewInput(MAIN, "README.md")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("1");
  await tabs.nth(0).click();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("2");
  await expect(text(page, "README.md")).toHaveText("R21ead me");
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
});

test("what is typed is saved once there is a pause, and shows in other windows", async ({
  context,
  page,
  repository,
}) => {
  const read = () => readFileSync(join(repository, "README.md"), "utf8");
  await row(page, "README.md").click();
  const other = await context.newPage();
  await new Workbench(other).open();
  await expect(text(other, "README.md")).toHaveText("Read me");

  await goToEnd(page, "README.md");
  await page.keyboard.type(" first");
  expect(read()).toBe("Read me");
  await expect.poll(read).toBe("Read me first");
  await expect(text(other, "README.md")).toHaveText("Read me first");
  // The answer from the server leaves the cursor where it is.
  await page.keyboard.type("!");
  await expect.poll(read).toBe("Read me first!");

  await goToEnd(other, "README.md");
  await other.keyboard.type("?");
  await expect(text(page, "README.md")).toHaveText("Read me first!?");
  // The cursor stays in its place in the line that the other window changes.
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("1");
  await expect(text(other, "README.md")).toHaveText("1Read me first!?");
  await other.keyboard.type("2");
  await expect(text(page, "README.md")).toHaveText("1Read me first!?2");
  await page.keyboard.type("3");
  await expect.poll(read).toBe("13Read me first!?2");
});

test("Control and S save right away, and so do leaving the tab and closing the page", async ({
  page,
  repository,
  workbench,
}) => {
  const read = () => readFileSync(join(repository, "README.md"), "utf8");
  // Less than it takes until a change is saved without this.
  const soon = { timeout: 400, intervals: [10] };
  await row(page, "src").click();
  await row(page, "app.ts").click();
  await row(page, "README.md").click();
  await goToEnd(page, "README.md");
  await page.keyboard.type("1");
  await page.keyboard.press("Control+s");
  await expect.poll(read, soon).toBe("Read me1");
  await page.keyboard.type("2");
  await workbench.tabs("Main section").nth(0).click();
  await expect.poll(read, soon).toBe("Read me12");

  await workbench.tabs("Main section").nth(1).click();
  await goToEnd(page, "README.md");
  await page.keyboard.type("3");
  await page.getByRole("button", { name: "Close README.md" }).click();
  await expect.poll(read, soon).toBe("Read me123");

  await row(page, "README.md").click();
  await goToEnd(page, "README.md");
  await page.keyboard.type("4");
  await page.reload();
  await expect.poll(read).toBe("Read me1234");
  await expect(text(page, "README.md")).toHaveText("Read me1234");
});

test.describe("without a save after a pause", () => {
  test.use({ saveDelay: 60_000 });

  test("a file is saved when its editor loses the focus, also while another window has it open", async ({
    context,
    page,
    repository,
    workbench,
  }) => {
    const read = () => readFileSync(join(repository, "README.md"), "utf8");
    await row(page, "README.md").click();
    await openOther(context, "README.md", "Read me");
    await goToEnd(page, "README.md");
    await page.keyboard.type("1");
    await expect(workbench.unsavedMarks(MAIN)).toHaveCount(1);
    expect(read()).toBe("Read me");
    await row(page, "src").click();
    await expect.poll(read).toBe("Read me1");
    await expect(workbench.unsavedMarks(MAIN)).toHaveCount(0);
  });

  test("a file that is not saved has a circle on its tab, in every window, which leaves the tab as it is", async ({
    context,
    page,
    workbench,
  }) => {
    await row(page, "README.md").click();
    const other = new Workbench(await openOther(context, "README.md", "Read me"));
    const marks = workbench.unsavedMarks(MAIN);
    const tab = workbench.tabs(MAIN).nth(0);
    await goToEnd(page, "README.md");
    await expect(marks).toHaveCount(0);
    const before = await tab.boundingBox();
    await page.keyboard.type("1");
    await expect(marks).toHaveCount(1);
    await expect(other.unsavedMarks(MAIN)).toHaveCount(1);
    expect(await tab.boundingBox()).toEqual(before);
    // It is in the corner of the icon.
    const mark = await marks.boundingBox();
    const icon = await tab.locator("img").boundingBox();
    if (!mark || !icon) throw new Error("the icon does not show");
    expect(Math.abs(mark.x + mark.width / 2 - (icon.x + icon.width))).toBeLessThanOrEqual(1);
    expect(Math.abs(mark.y + mark.height / 2 - icon.y)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Control+s");
    await expect(marks).toHaveCount(0);
    await expect(other.unsavedMarks(MAIN)).toHaveCount(0);
  });
});

test("a change to the file goes together with what is typed at the same time", async ({
  page,
  repository,
}) => {
  const path = join(repository, "long.txt");
  await row(page, "long.txt").click();
  await goToEnd(page, "long.txt");
  await page.keyboard.type(" mine");
  // This is before what was typed is saved, and the line moves because of it.
  writeFileSync(path, `added\n${LONG.replace("line 200\n", "theirs\n")}`);
  const merged = `added\n${LONG.replace("line 200\n", "theirs\n")} mine`;
  await expect.poll(() => readFileSync(path, "utf8")).toBe(merged);
  // The cursor has moved along.
  await page.keyboard.type("!");
  await expect.poll(() => readFileSync(path, "utf8")).toBe(`${merged}!`);
});

test("changes can be undone, also after another tab has shown", async ({ page, repository, workbench }) => {
  const read = () => readFileSync(join(repository, "README.md"), "utf8");
  await row(page, "long.txt").click();
  await row(page, "README.md").click();
  await goToEnd(page, "README.md");
  await page.keyboard.type("!");
  await expect.poll(read).toBe("Read me!");
  await workbench.tabs("Main section").nth(0).click();
  await expect(text(page, "long.txt")).toContainText("line 1");
  await workbench.tabs("Main section").nth(1).click();
  await text(page, "README.md").click();
  await page.keyboard.press("Control+z");
  await expect(text(page, "README.md")).toHaveText("Read me");
  await expect.poll(read).toBe("Read me");
});

/** Opens the same page in another window, where the file has its tab too, and waits until it shows. */
async function openOther(context: BrowserContext, name: string, content: string) {
  const other = await context.newPage();
  await new Workbench(other).open();
  await expect(text(other, name)).toHaveText(content);
  return other;
}

test("undo is only for the changes of this window", async ({ context, page, repository }) => {
  const read = () => readFileSync(join(repository, "README.md"), "utf8");
  await row(page, "README.md").click();
  const other = await openOther(context, "README.md", "Read me");
  await goToEnd(page, "README.md");
  await page.keyboard.type(" mine");
  await expect(text(other, "README.md")).toHaveText("Read me mine");
  await goToEnd(other, "README.md");
  await other.keyboard.press("Control+Home");
  await other.keyboard.type("theirs ");
  await expect(text(page, "README.md")).toHaveText("theirs Read me mine");
  await expect.poll(read).toBe("theirs Read me mine");
  writeFileSync(join(repository, "README.md"), "theirs Read me mine, disk");
  await expect(text(page, "README.md")).toHaveText("theirs Read me mine, disk");

  await page.keyboard.press("Control+z");
  await expect(text(page, "README.md")).toHaveText("theirs Read me, disk");
  await page.keyboard.press("Control+z");
  await expect(text(page, "README.md")).toHaveText("theirs Read me, disk");
  await page.keyboard.press("Control+Shift+z");
  await expect(text(other, "README.md")).toHaveText("theirs Read me mine, disk");
  // The cursor is where that was done.
  await page.keyboard.type("!");
  await expect.poll(read).toBe("theirs Read me mine!, disk");
});

test("two that type in the same place do not mix up their texts", async ({ context, page }) => {
  await row(page, "README.md").click();
  const other = await openOther(context, "README.md", "Read me");
  for (const viewer of [page, other]) await goToEnd(viewer, "README.md");
  for (const [one, two] of ["ax", "by", "cz"]) {
    await page.keyboard.type(one ?? "");
    await expect(text(other, "README.md")).toContainText(one ?? "");
    await other.keyboard.type(two ?? "");
    await expect(text(page, "README.md")).toContainText(two ?? "");
  }
  await expect(text(page, "README.md")).toHaveText(/^Read\sme(abcxyz|xyzabc)$/);
});

test("others show with their cursor and what they have selected, each in a color of its own", async ({
  context,
  page,
}) => {
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  const second = await openOther(context, "README.md", "Read me");
  const third = await openOther(context, "README.md", "Read me");
  const cursors = page.locator(".collaborator-cursor");
  const selections = page.locator(".collaborator-selection");
  /** The left and right end of something, in whole pixels. */
  const ends = async (locator: Locator) => {
    const box = await locator.boundingBox();
    return box && { left: Math.round(box.x), right: Math.round(box.x + box.width) };
  };
  const words = await ends(text(page, "README.md").locator(".view-line > span"));
  if (!words) throw new Error("the text is not visible");

  // Nobody has put the cursor anywhere.
  await expect(cursors).toHaveCount(0);
  await goToEnd(second, "README.md");
  await expect(cursors).toHaveCount(1);
  await expect.poll(async () => (await ends(cursors))?.left).toBe(words.right);
  await second.keyboard.press("Home");
  await expect.poll(async () => (await ends(cursors))?.left).toBe(words.left);
  await expect(selections).toHaveCount(0);

  await second.keyboard.press("Shift+End");
  await expect(selections).toHaveCount(1);
  await expect.poll(() => ends(selections)).toEqual(words);
  await expect.poll(async () => (await ends(cursors))?.left).toBe(words.right);
  const border = (locator: Locator) =>
    locator.evaluate((element) => getComputedStyle(element).borderLeftColor);
  const orange = await border(cursors);
  // The selection has the same color, but lets the text through.
  const background = await selections.evaluate((element) => getComputedStyle(element).backgroundColor);
  const toNumbers = (color: string) => color.match(/[\d.]+/g)?.map(Number) ?? [];
  const scaled = toNumbers(background)
    .slice(0, 3)
    .map((value) => Math.round(value * (value <= 1 ? 255 : 1)));
  expect(scaled).toEqual(toNumbers(orange).slice(0, 3));
  expect(toNumbers(background)[3]).toBeCloseTo(0.3);

  // They stay with their text when that moves.
  await goToEnd(page, "README.md");
  await page.keyboard.press("Home");
  await page.keyboard.type("Do ");
  await expect(text(second, "README.md")).toHaveText("Do Read me");
  await expect.poll(async () => (await ends(selections))?.left).toBeGreaterThan(words.left);
  await second.keyboard.press("Control+c");
  await expect(second.locator(".collaborator-cursor")).toHaveCount(1);

  await goToEnd(third, "README.md");
  await expect(cursors).toHaveCount(2);
  const colors = await Promise.all((await cursors.all()).map(border));
  expect(new Set(colors).size).toBe(2);
  // Everyone has the same color for each other.
  await expect(third.locator(".collaborator-cursor")).toHaveCount(2);
  expect(await border(second.locator(".collaborator-cursor").first())).not.toBe(orange);
  expect(await Promise.all((await third.locator(".collaborator-cursor").all()).map(border))).toContain(
    orange,
  );

  // They are gone with their window.
  await third.close();
  await expect(cursors).toHaveCount(1);
  await second.close();
  await expect(cursors).toHaveCount(0);
  await expect(selections).toHaveCount(0);
});

/** The lines of a file with a mark next to their number, from top to bottom. */
async function lineChanges(page: Page, name: string) {
  const lines = await editor(page, name)
    .locator(".margin-view-overlays > div")
    .evaluateAll((lines) =>
      lines.map((line) => ({
        number: Number(line.querySelector(".line-numbers")?.textContent),
        change: line.querySelector(".line-change")?.className.match(/line-(added|modified|removed-\w+)/)?.[1],
      })),
    );
  return lines
    .filter(({ change }) => change)
    .sort((a, b) => a.number - b.number)
    .map(({ number, change }) => `${number} ${change}`);
}

test("lines that were added, modified or removed since the last commit have a mark", async ({
  context,
  page,
  repository,
}) => {
  const file = join(repository, "long.txt");
  await row(page, "long.txt").click();
  await expect(text(page, "long.txt")).toContainText("line 1");
  const other = await context.newPage();
  await new Workbench(other).open();
  await expect(text(other, "long.txt")).toContainText("line 1");
  expect(await lineChanges(page, "long.txt")).toEqual([]);

  // While it is typed, before it is saved.
  await text(page, "long.txt").locator(".view-line").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect.poll(() => lineChanges(page, "long.txt")).toEqual(["1 modified"]);
  await expect.poll(() => lineChanges(other, "long.txt")).toEqual(["1 modified"]);
  await page.keyboard.press("Control+z");
  await expect.poll(() => lineChanges(page, "long.txt")).toEqual([]);

  // From outside of the editor.
  const changed = LONG.replace("line 1\n", "")
    .replace("line 4\n", "line 4\nnew\nnew\n")
    .replace("line 6\n", "line six\n")
    .replace("line 9\n", "");
  writeFileSync(file, changed);
  const marks = ["1 removed-above", "4 added", "5 added", "7 modified", "9 removed-below"];
  await expect.poll(() => lineChanges(page, "long.txt")).toEqual(marks);
  const color = (name: string) =>
    page
      .locator(`.line-${name}`)
      .first()
      .evaluate((element) => getComputedStyle(element, "::before").borderLeftColor);
  const colors = await Promise.all(["added", "modified", "removed-below"].map(color));
  expect(new Set(colors).size).toBe(3);

  // They are still there after another tab, and gone with a commit.
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  await row(page, "long.txt").click();
  await expect.poll(() => lineChanges(page, "long.txt")).toEqual(marks);
  git(repository, "commit", "--all", "--message=Lines");
  await expect.poll(() => lineChanges(page, "long.txt")).toEqual([]);
  await expect.poll(() => lineChanges(other, "long.txt")).toEqual([]);
});

/** The colors on the left of the scroll bar, from top to bottom, each with the line that it starts at. */
async function scrollBarChanges(page: Page, name: string) {
  return editor(page, name)
    .locator("canvas.decorationsOverviewRuler")
    .evaluate((canvas: HTMLCanvasElement) => {
      const names: Record<string, string> = {
        "55,178,77": "added",
        "34,139,230": "modified",
        "139,26,26": "removed",
      };
      const pixels = canvas.getContext("2d")?.getImageData(2, 0, 1, canvas.height).data ?? [];
      const colors = Array.from({ length: canvas.height }, (_, y) => {
        return names[pixels.slice(4 * y, 4 * y + 3).join()];
      });
      return colors.flatMap((color, y) =>
        color && color !== colors[y - 1] ? [{ color, place: y / canvas.height }] : [],
      );
    });
}

test("lines that changed since the last commit have a color on the scroll bar", async ({
  page,
  repository,
}) => {
  await row(page, "long.txt").click();
  await expect(text(page, "long.txt")).toContainText("line 1");
  expect(await scrollBarChanges(page, "long.txt")).toEqual([]);

  const added = Array.from({ length: 30 }, () => "new\n").join("");
  const changed = LONG.replace("line 50\n", `line 50\n${added}`)
    .replace("line 150\n", "line one\n")
    .replace("line 250\n", "");
  writeFileSync(join(repository, "long.txt"), changed);
  const colors = async () => (await scrollBarChanges(page, "long.txt")).map(({ color }) => color);
  // None of them are in view but the first.
  await expect.poll(colors).toEqual(["added", "modified", "removed"]);
  const [first = 0, second = 0, third = 0] = (await scrollBarChanges(page, "long.txt")).map(
    ({ place }) => place,
  );
  // They are at lines 51, 180 and 279.
  expect((third - first) / (second - first)).toBeCloseTo((279 - 51) / (180 - 51), 1);

  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(colors).toEqual(["added", "modified", "removed"]);
  git(repository, "commit", "--all", "--message=Lines");
  await expect.poll(colors).toEqual([]);
});

test("a new file has no marks until it is committed", async ({ page, repository }) => {
  writeFileSync(join(repository, "new.txt"), "one\ntwo");
  git(repository, "add", "new.txt");
  await row(page, "new.txt").click();
  await goToEnd(page, "new.txt");
  await page.keyboard.type("!");
  await expect.poll(() => readFileSync(join(repository, "new.txt"), "utf8")).toBe("one\ntwo!");
  // Longer than it takes until the server looks at the last commit again.
  await page.waitForTimeout(1500);
  expect(await lineChanges(page, "new.txt")).toEqual([]);
  git(repository, "commit", "--all", "--message=New");
  await page.keyboard.type("!");
  await expect.poll(() => lineChanges(page, "new.txt")).toEqual(["2 modified"]);
});

test("only what is typed changes the file", async ({ page, repository, workbench }) => {
  const mixed = "\uFEFFone\r\ntwo\r\n\r\nno end";
  writeFileSync(join(repository, "README.md"), mixed);
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toContainText("no end");
  await text(page, "README.md").click();
  await workbench.addTab("Main section", 1);
  // Longer than it takes to save a change.
  await page.waitForTimeout(800);
  expect(readFileSync(join(repository, "README.md"), "utf8")).toBe(mixed);

  await workbench.tabs("Main section").nth(0).click();
  await goToEnd(page, "README.md");
  await page.keyboard.press("Enter");
  await page.keyboard.type("more");
  await expect.poll(() => readFileSync(join(repository, "README.md"), "utf8")).toBe(`${mixed}\r\nmore`);
});

test("a file that cannot be saved cannot be edited, until it can", async ({ page, repository }) => {
  test.skip(process.getuid?.() === 0, "the superuser can write everything");
  const path = join(repository, "README.md");
  chmodSync(path, 0o444);
  await row(page, "README.md").click();
  await goToEnd(page, "README.md");
  await page.keyboard.type("no");
  await expect(text(page, "README.md")).toHaveText("Read me");
  chmodSync(path, 0o644);
  // Longer than it takes to notice that.
  await page.waitForTimeout(500);
  await goToEnd(page, "README.md");
  await page.keyboard.type("!");
  await expect.poll(() => readFileSync(path, "utf8")).toBe("Read me!");
});

test("changes to a file show right away, in every window, and leave it scrolled as it is", async ({
  context,
  page,
  repository,
}) => {
  await row(page, "long.txt").click();
  await expect(text(page, "long.txt")).toContainText("line 1");
  const other = await context.newPage();
  await new Workbench(other).open();
  await expect(text(other, "long.txt")).toContainText("line 1");

  await text(page, "long.txt").click();
  await page.keyboard.press("Control+End");
  await expect(text(page, "long.txt")).toContainText("line 300");
  writeFileSync(
    join(repository, "long.txt"),
    LONG.replace("line 300", "changed").replace("line 1\n", "first\n"),
  );
  await expect(text(page, "long.txt")).toContainText("changed");
  await expect(text(other, "long.txt")).toContainText("first");
});

test("a file is scrolled to where it was when its tab shows again", async ({ page, workbench }) => {
  await row(page, "README.md").click();
  await row(page, "long.txt").click();
  await expect(text(page, "long.txt")).toContainText("line 1");
  await text(page, "long.txt").click();
  await page.keyboard.press("Control+End");
  await expect(text(page, "long.txt")).toContainText("line 300");
  await workbench.tabs("Main section").nth(0).click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  await workbench.tabs("Main section").nth(1).click();
  await expect(text(page, "long.txt")).toContainText("line 300");
});

test("files stay scrolled to where they were after a reload, and after their tab is closed", async ({
  page,
  workbench,
}) => {
  const tabs = workbench.tabs("Main section");
  const firstLine = (name: string) =>
    text(page, name).evaluate((lines) => {
      const { top } = lines.closest(".monaco-editor")?.getBoundingClientRect() ?? { top: 0 };
      const places = [...lines.children].map((line) => ({
        text: line.textContent,
        top: line.getBoundingClientRect().top - top,
      }));
      return places.filter((line) => line.top >= 0).sort((a, b) => a.top - b.top)[0];
    });
  const scroll = async (name: string, distance: number) => {
    await expect(text(page, name)).toContainText("line 1");
    const before = await firstLine(name);
    await text(page, name).hover();
    await page.mouse.wheel(0, distance);
    await expect.poll(() => firstLine(name)).not.toEqual(before);
    // It can move over more than one frame.
    await page.waitForTimeout(300);
    return firstLine(name);
  };
  await row(page, "long.txt").click();
  const place = await scroll("long.txt", 1505);
  await page.reload();
  await expect.poll(() => firstLine("long.txt")).toEqual(place);

  // Also while another file shows.
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  await page.reload();
  await expect(text(page, "README.md")).toHaveText("Read me");
  await tabs.nth(0).click();
  await expect.poll(() => firstLine("long.txt")).toEqual(place);

  // And with another name.
  await workbench.renameTab("Main section", 0, "longer.txt");
  await expect.poll(() => firstLine("longer.txt")).toEqual(place);
  await page.reload();
  await expect.poll(() => firstLine("longer.txt")).toEqual(place);

  await (await workbench.openTabMenu("Main section", 0)).close.click();
  await expect(tabs).toHaveText(["README.md"]);
  await row(page, "longer.txt").click();
  await expect.poll(() => firstLine("longer.txt")).toEqual(place);
  await (await workbench.openTabMenu("Main section", 1)).close.click();
  await expect(tabs).toHaveText(["README.md"]);
  await page.reload();
  await row(page, "longer.txt").click();
  await expect.poll(() => firstLine("longer.txt")).toEqual(place);
});

test("a new file starts at the top, also where another one was deleted or renamed", async ({
  page,
  repository,
  workbench,
}) => {
  const tabs = workbench.tabs("Main section");
  const pick = async (name: string, label: string) => {
    await row(page, name).click({ button: "right" });
    await page.getByRole("menu", { name, exact: true }).getByRole("menuitem", { name: label }).click();
  };
  const remove = async () => {
    await pick("long.txt", "Delete");
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(row(page, "long.txt")).toHaveCount(0);
    await expect(tabs).toHaveCount(0);
  };
  const scrollToEnd = async () => {
    await row(page, "long.txt").click();
    await expect(text(page, "long.txt")).toContainText("line 1line 2");
    await text(page, "long.txt").click();
    await page.keyboard.press("Control+End");
    await expect(text(page, "long.txt")).toContainText("line 300");
  };
  const close = async () => {
    await (await workbench.openTabMenu("Main section", 0)).close.click();
    await expect(tabs).toHaveCount(0);
  };

  /** With another file, as the server does not tell of one that is only gone for a moment. */
  const add = (other: string) => {
    for (const name of ["long.txt", other]) writeFileSync(join(repository, name), LONG);
  };

  // While its tab shows it, and then without one.
  await scrollToEnd();
  await remove();
  add("a.txt");
  await scrollToEnd();
  await close();
  await remove();
  add("b.txt");
  await scrollToEnd();
  await close();

  // The place goes along with another name.
  await pick("long.txt", "Rename");
  await page.getByRole("tree").getByRole("textbox", { name: "File name" }).fill("longer.txt");
  await page.keyboard.press("Enter");
  await row(page, "longer.txt").click();
  await expect(text(page, "longer.txt")).toContainText("line 300");
  await close();
  add("c.txt");
  await scrollToEnd();
  await workbench.renameTab("Main section", 0, "longest.txt");
  await expect(text(page, "longest.txt")).toContainText("line 300");
  await close();
  add("d.txt");
  await scrollToEnd();
});

test("the tooltip of a button at the edge of the editor does not cover the button", async ({ page }) => {
  await row(page, "README.md").click();
  await text(page, "README.md").click();
  await page.keyboard.press("Control+f");
  const button = editor(page, "README.md").getByRole("button", { name: "Close (Escape)" });
  // It is still on its way in at first. The mouse only goes there once it is in place.
  await button.hover();
  const tooltip = page.locator(".workbench-hover-container");
  await expect(tooltip).toHaveText("Close (Escape)");
  const [above, below] = [await tooltip.boundingBox(), await button.boundingBox()];
  if (!above || !below) throw new Error("the tooltip or the button is not visible");
  // The tip of its arrow can touch the button.
  expect(above.y + above.height).toBeLessThan(below.y + 3);
});

test("a file that cannot show says why, until it can", async ({ page, repository }) => {
  const alert = page.getByRole("main").getByRole("alert");
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  unlinkSync(join(repository, "README.md"));
  await expect(alert).toHaveText("The server could not read this file");
  writeFileSync(join(repository, "README.md"), new Uint8Array([0, 1, 2]));
  await expect(alert).toHaveText("This file is not text");
  writeFileSync(join(repository, "README.md"), "Back");
  await expect(text(page, "README.md")).toHaveText("Back");
  await expect(alert).toHaveCount(0);
});

test("a loader shows until the server has sent the file", async ({ page, workbench }) => {
  let held = Promise.resolve();
  await page.routeWebSocket(/\/api\/documents/, async (socket) => {
    await held;
    socket.connectToServer();
  });
  // Only connections from after a load go through the route.
  await workbench.open();
  await expect(row(page, "README.md")).toBeVisible();

  const { promise, resolve: release } = Promise.withResolvers<void>();
  held = promise;
  const loader = page.getByRole("status", { name: "Loading file" });
  await row(page, "README.md").click();
  await expect(loader).toBeVisible();
  await expect(loader).toHaveCSS("opacity", "1");
  release();
  await expect(text(page, "README.md")).toHaveText("Read me");
  await expect(loader).toHaveCount(0);
});

test("a tab with a file can move to the bottom panel, and a click on the file brings it back", async ({
  page,
  workbench,
}) => {
  const [main, bottom] = [workbench.tabs("Main section"), workbench.tabs("Bottom panel")];
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  await workbench.dragTabOver("Main section", 0, 0);
  await page.mouse.up();
  await expect(main).toHaveCount(0);
  await expect(bottom).toHaveText(["README.md", SHELL]);
  await expect(text(page, "README.md")).toHaveText("Read me");

  await workbench.closeButton("Bottom panel").click();
  await row(page, "README.md").click();
  await expect(main).toHaveText(["README.md"]);
  await expect(text(page, "README.md")).toHaveText("Read me");
  await workbench.openButton("Bottom panel").click();
  await expect(bottom).toHaveText([SHELL]);
});

test("open files are still there after a reload, and every session has those of its own worktree", async ({
  page,
  root,
  workbench,
}) => {
  await row(page, "README.md").click();
  await page.reload();
  await expect(text(page, "README.md")).toHaveText("Read me");

  await workbench.addSession("other");
  await expect(workbench.tabs("Main section")).toHaveCount(0);
  writeFileSync(join(root, "config/mp-dev/worktrees/e2e-other/README.md"), "Other");
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Other");
  await workbench.sessions().nth(0).click();
  await expect(text(page, "README.md")).toHaveText("Read me");
});

test("an open file is up to date after the server could not be reached", async ({ page, repository }) => {
  const connection = await controlConnection(page);
  await page.reload();
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me");
  connection.lose();
  const warning = page.getByRole("dialog", { name: "Disconnected" });
  await expect(warning).toBeVisible();
  // As an editor would save it.
  writeFileSync(join(repository, "temporary"), "New");
  renameSync(join(repository, "temporary"), join(repository, "README.md"));
  connection.restore();
  await expect(warning).toHaveCount(0);
  await expect(text(page, "README.md")).toHaveText("New");
});

test("what was typed just before the connection was lost is there once it is back", async ({
  page,
  repository,
}) => {
  const path = join(repository, "long.txt");
  const connection = await controlConnection(page);
  await page.reload();
  await row(page, "long.txt").click();
  await goToEnd(page, "long.txt");
  await page.keyboard.type(" mine");
  connection.lose();
  await expect(page.getByRole("dialog", { name: "Disconnected" })).toBeVisible();
  await expect.poll(() => readFileSync(path, "utf8")).toBe(`${LONG} mine`);
  writeFileSync(path, readFileSync(path, "utf8").replace("line 1\n", "theirs\n"));
  connection.restore();
  const merged = `${LONG.replace("line 1\n", "theirs\n")} mine`;
  await text(page, "long.txt").click();
  await page.keyboard.press("Control+Home");
  await expect(text(page, "long.txt")).toContainText("theirs");
  await goToEnd(page, "long.txt");
  await page.keyboard.type("!");
  await expect.poll(() => readFileSync(path, "utf8")).toBe(`${merged}!`);
});

const MAIN = "Main section";

test("a file cannot get a name that is taken, or that is not one", async ({
  page,
  repository,
  workbench,
}) => {
  const input = workbench.tabNameInput(MAIN);
  await row(page, "long.txt").click();
  await workbench.tabs(MAIN).nth(0).dblclick();
  for (const name of ["README.md", "src", "src/new", ".."]) {
    await input.fill(name);
    await input.press("Enter");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toBeEditable();
  }
  await input.press("Escape");
  await expect(workbench.tabs(MAIN)).toHaveText(["long.txt"]);
  expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("Read me");
});

test("a renamed file stays in its directory, with what was typed, and shows in other windows", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  await row(page, "docs").click();
  await row(page, "a, b?.md").click();
  const other = await openOther(context, "a, b?.md", "# Title");
  await goToEnd(page, "a, b?.md");
  await page.keyboard.type("const");
  await workbench.tabs(MAIN).nth(0).dblclick();
  await workbench.tabNameInput(MAIN).fill("b.ts");
  await workbench.tabNameInput(MAIN).press("Enter");
  await expect(workbench.tabs(MAIN)).toHaveText(["b.ts"]);
  expect(readFileSync(join(repository, "docs/b.ts"), "utf8")).toBe("# Titleconst");
  expect(existsSync(join(repository, "docs/a, b?.md"))).toBe(false);
  await expect(new Workbench(other).tabs(MAIN)).toHaveText(["b.ts"]);
  await expect(text(other, "b.ts")).toHaveText("# Titleconst");

  // It goes on where it was, with the colors for its new name, and what was typed can still be undone.
  await expect(workbench.viewInput(MAIN, "b.ts")).toBeFocused();
  await page.keyboard.type(" a = 1");
  await expect(text(other, "b.ts")).toHaveText("# Titleconst a = 1");
  await page.keyboard.press("Home");
  await page.keyboard.type("const b = 2;");
  const color = () =>
    text(page, "b.ts")
      .locator("span span")
      .getByText("const", { exact: true })
      .first()
      .evaluate((element) => getComputedStyle(element).color);
  await expect.poll(color).toBe("rgb(0, 0, 255)");
  for (let count = 0; count < 5; count++) await page.keyboard.press("Control+z");
  await expect(text(page, "b.ts")).toHaveText("# Title");
  await expect.poll(() => readFileSync(join(repository, "docs/b.ts"), "utf8")).toBe("# Title");
  expect(readdirSync(join(repository, "docs"))).toEqual(["b.ts"]);
});

test("a tab with a file that cannot be saved only closes after it is confirmed", async ({
  page,
  repository,
  workbench,
}) => {
  test.skip(process.getuid?.() === 0, "the superuser can write everything");
  const path = join(repository, "README.md");
  await row(page, "README.md").click();
  await goToEnd(page, "README.md");
  await page.keyboard.type("!");
  chmodSync(path, 0o444);
  const modal = workbench.closeTabModal("README.md");
  await workbench.tabs(MAIN).nth(0).click({ button: "middle" });
  await expect(modal).toContainText("The server could not save this file");
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toHaveCount(0);
  await expect(workbench.unsavedMarks(MAIN)).toHaveCount(1);

  await workbench.tabs(MAIN).nth(0).click({ button: "middle" });
  await modal.getByRole("button", { name: "Close tab" }).click();
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  expect(readFileSync(path, "utf8")).toBe("Read me");
  // What was typed is still there.
  chmodSync(path, 0o644);
  await row(page, "README.md").click();
  await expect(text(page, "README.md")).toHaveText("Read me!");
  await expect.poll(() => readFileSync(path, "utf8")).toBe("Read me!");
});
