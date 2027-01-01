import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, holdAnswers, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";
const TITLE = "Search Results";

const LONG = Array.from({ length: 300 }, (_, index) => `needle ${index + 1}`).join("\n");

/** Finds and drives the form in the left panel, and the results in their tab. */
class Search {
  constructor(private readonly page: Page) {}

  field(name: "Search" | "Exclude pattern") {
    return this.page.getByRole("textbox", { name, exact: true });
  }

  toggle(name: "Match case" | "Regular expression") {
    return this.page.getByRole("button", { name });
  }

  advanced() {
    return this.page.getByRole("button", { name: "Advanced" });
  }

  ignoredCheckbox() {
    return this.page.getByRole("checkbox", { name: "Include ignored files" });
  }

  /** The patterns that were added, from top to bottom. */
  excluded() {
    return this.page.getByRole("list", { name: "Excluded patterns" }).getByRole("listitem");
  }

  results() {
    return this.page.getByRole("region", { name: TITLE });
  }

  /** What was found, from top to bottom. */
  rows() {
    return this.results().getByRole("button");
  }

  /** The row for a line, by all that it shows. */
  line(number: number, text: string) {
    return this.rows().filter({ hasText: new RegExp(`^${number}${text}$`) });
  }

  status() {
    return this.page.locator(".text-page-bar").getByRole("status");
  }

  async open() {
    await this.page.getByRole("button", { name: "Search", exact: true }).first().click();
    await expect(this.field("Search")).toBeFocused();
  }

  async run(pattern: string) {
    await this.field("Search").fill(pattern);
    await this.field("Search").press("Enter");
  }
}

let search: Search;

test.beforeEach(async ({ page, repository, workbench }) => {
  const files = {
    "src/apple/tree.ts": "const apple = 1;\n\tuse(apple, Apple);\n",
    "src/pear.ts": "const pear = 1;\n",
    "docs/apples.md": "# Fruit\n\nAn apple a day\n",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repository, file)), { recursive: true });
    writeFileSync(join(repository, file), text);
  }
  search = new Search(page);
  await workbench.open();
});

test("a search finds files, directories and lines, which show in a tab in the main section", async ({
  page,
  workbench,
}) => {
  expect(await workbench.iconNames("left")).toEqual(["Worktree", "Search"]);
  await search.open();
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await search.run("apple");
  await expect(workbench.tabs(MAIN)).toHaveText([TITLE]);
  await expect(search.rows()).toHaveText([
    "apples.mddocs",
    "3An apple a day",
    "applesrc",
    "tree.tssrc/apple",
    "1const apple = 1;",
    "2use(apple, Apple);",
  ]);
  await expect(search.results().locator("mark")).toHaveText([
    ...["apple", "apple", "apple", "apple", "apple", "Apple"],
  ]);
  // The file with the last two lines was not found by its name.
  await expect(search.status()).toHaveText("5 results");
  await expect(search.field("Search")).toBeFocused();

  // The next one takes the place of it.
  await search.run("pear");
  await expect(search.rows()).toHaveText(["pear.tssrc", "1const pear = 1;"]);
  await search.run("banana");
  await expect(search.status()).toHaveText("No results");
  await expect(search.rows()).toHaveCount(0);
  await expect(workbench.tabs(MAIN)).toHaveCount(1);
  await expect(page.locator(".text-page-bar [title]")).toHaveText("banana");
});

test("a search can look at the case, and take a regular expression", async ({ page }) => {
  await search.open();
  await search.toggle("Match case").click();
  await expect(search.field("Search")).toBeFocused();
  await search.run("Apple");
  await expect(search.rows()).toHaveText(["tree.tssrc/apple", "2use(apple, Apple);"]);
  // It searches again with each option that changes.
  await search.toggle("Match case").click();
  await expect(search.status()).toHaveText("5 results");

  await search.run("^const (pear|apple)");
  await expect(search.status()).toHaveText("No results");
  await search.toggle("Regular expression").click();
  await expect(search.status()).toHaveText("2 results");
  await expect(search.results().locator("mark")).toHaveText(["const apple", "const pear"]);

  const alert = page.getByText("Invalid regular expression");
  await search.run("(");
  await expect(alert).toBeVisible();
  // What was found before stays.
  await expect(search.status()).toHaveText("2 results");
  await search.toggle("Regular expression").click();
  await expect(alert).toHaveCount(0);
  await expect(search.status()).toHaveText("1 result");
  await search.toggle("Regular expression").click();
  await expect(alert).toBeVisible();
});

test("a search starts once nothing was typed for 2 seconds", async ({ page, workbench }) => {
  await search.open();
  const input = search.field("Search");
  await input.pressSequentially("pea");
  await page.waitForTimeout(1300);
  await input.pressSequentially("r");
  await page.waitForTimeout(1300);
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await expect(search.rows()).toHaveText(["pear.tssrc", "1const pear = 1;"]);
  await expect(input).toBeFocused();

  // Without a text there is nothing to look for, and what was found stays.
  await input.fill("");
  await page.waitForTimeout(2300);
  await expect(search.rows()).toHaveCount(2);
  await search.toggle("Match case").click();
  await expect(search.status()).toHaveText("2 results");
  await input.fill("Apple");
  await expect(search.status()).toHaveText("1 result");
});

test("a search that starts by itself does not take the place of what has the focus", async ({
  page,
  workbench,
}) => {
  await workbench.addTab(MAIN, 1);
  await search.open();
  await search.field("Search").fill("pear");
  await workbench.viewInput(MAIN, "file-1").focus();
  await page.waitForTimeout(2300);
  await page.keyboard.insertText("still here");
  await expect(workbench.viewContent(MAIN, "file-1").locator(".view-lines")).toHaveText("still here");
  await expect(workbench.tabs(MAIN)).toHaveText(["file-1"]);
  await search.field("Search").press("Enter");
  await expect(search.rows()).toHaveCount(2);

  // Nor of the form, once the results are in the same panel.
  await workbench.dragTabToIcon([MAIN, 1], ["left", 0]);
  await page.mouse.up();
  await expect(workbench.panel("Left panel").getByRole("region", { name: TITLE })).toBeVisible();
  await search.open();
  await search.toggle("Match case").click();
  await search.field("Search").fill("apple");
  await page.waitForTimeout(2300);
  await expect(search.field("Search")).toBeFocused();
  await search.field("Search").press("Enter");
  await expect(search.status()).toHaveText("5 results");
});

test("the advanced options are closed at first, and stay open once they were opened", async ({
  page,
  workbench,
}) => {
  await search.open();
  await expect(search.advanced()).toHaveAttribute("aria-expanded", "false");
  await expect(search.ignoredCheckbox()).toHaveCount(0);
  await expect(search.field("Exclude pattern")).toHaveCount(0);
  await search.advanced().click();
  await expect(search.ignoredCheckbox()).not.toBeChecked();
  await expect(search.field("Exclude pattern")).toBeVisible();
  await workbench.icon("Left panel").click();
  await search.open();
  await expect(search.field("Exclude pattern")).toBeVisible();
  await page.reload();
  await expect(search.field("Exclude pattern")).toBeVisible();
  await search.advanced().click();
  await expect(search.field("Exclude pattern")).toHaveCount(0);
});

test("a search leaves out the paths of every pattern that was added", async ({ page }) => {
  await search.open();
  await search.advanced().click();
  const input = search.field("Exclude pattern");
  const addButton = page.getByRole("button", { name: "Add pattern" });
  await expect(addButton).toBeDisabled();

  // It does not count while it is only typed.
  await input.fill("TREE");
  await search.run("a");
  await expect(search.rows().filter({ hasText: "tree.ts" })).toHaveCount(1);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  // A part of a name is enough.
  await expect(search.excluded()).toHaveText(["*TREE*"]);
  await expect(search.rows().filter({ hasText: "tree.ts" })).toHaveCount(0);
  await expect(search.rows().filter({ hasText: "apples.md" })).toHaveCount(1);
  await input.fill(" *.md ");
  await addButton.click();
  await expect(search.excluded()).toHaveText(["*TREE*", "*.md"]);
  await expect(search.rows()).toHaveText(["applesrc", "pear.tssrc", "1const pear = 1;"]);
  await input.fill("apple/");
  await input.press("Enter");
  await expect(search.excluded()).toHaveText(["*TREE*", "*.md", "apple/"]);
  await expect(search.rows()).toHaveText(["pear.tssrc", "1const pear = 1;"]);
  // Only once.
  await input.fill("TREE");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(search.excluded()).toHaveCount(3);

  // They still count while they do not show.
  await search.advanced().click();
  await page.reload();
  await expect(search.rows()).toHaveCount(2);
  await search.advanced().click();
  await page.getByRole("button", { name: "Remove apple/" }).click();
  await expect(search.excluded()).toHaveText(["*TREE*", "*.md"]);
  await expect(search.rows()).toHaveCount(3);
});

test("a search can also look in what Git ignores", async ({ page, repository }) => {
  writeFileSync(join(repository, ".gitignore"), "dist/\n");
  mkdirSync(join(repository, "dist"));
  writeFileSync(join(repository, "dist/out.js"), "pear();\n");
  await search.open();
  await search.run("pear");
  await expect(search.rows()).toHaveText(["pear.tssrc", "1const pear = 1;"]);
  await search.advanced().click();
  await search.ignoredCheckbox().check();
  await expect(search.rows()).toHaveText(["out.jsdist", "1pear();", "pear.tssrc", "1const pear = 1;"]);
  await page.reload();
  await expect(search.rows()).toHaveCount(4);
  await expect(search.ignoredCheckbox()).toBeChecked();
});

test("a click on a line selects what was found in the editor, wherever that was before", async ({
  page,
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "long.txt"), LONG);
  await search.open();
  await search.run("needle");
  await expect(search.status()).toHaveText("300 results");
  const readTop = () => search.results().evaluate(({ scrollTop }) => scrollTop);
  await search.line(200, "needle 200").click();
  await expect(workbench.tabs(MAIN)).toHaveText([TITLE, "long.txt"]);
  await expect(workbench.viewInput(MAIN, "long.txt")).toBeFocused();
  const text = workbench.viewContent(MAIN, "long.txt").locator(".view-lines");
  await expect(text).toContainText("needle 200");
  await page.keyboard.insertText("thread");
  await expect(text).toContainText("thread 200");

  // The results are still where they were, with the focus on the same line.
  await workbench.tabs(MAIN).first().click();
  await expect(search.line(200, "needle 200")).toBeFocused();
  await expect(search.line(200, "needle 200")).toBeInViewport();
  expect(await readTop()).toBeGreaterThan(1000);
  await page.keyboard.press("ArrowDown");
  await expect(search.line(201, "needle 201")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(workbench.viewInput(MAIN, "long.txt")).toBeFocused();
  await page.keyboard.insertText("rope");
  await expect(text).toContainText("rope 199");
  await expect
    .poll(() => readFileSync(join(repository, "long.txt"), "utf8"))
    .toContain("rope 199\nthread 200\n");

  // Others start at the top.
  await search.run("needle 1");
  await expect(search.status()).toHaveText("110 results");
  expect(await readTop()).toBe(0);
});

test("the results stay where they are, also with a click right after they were scrolled", async ({
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "long.txt"), LONG);
  await search.open();
  await search.run("needle");
  await expect(search.status()).toHaveText("300 results");
  // The browser tells the page that it was scrolled only after this.
  await search.results().evaluate((element) => {
    element.scrollTop = 3000;
    element.querySelector<HTMLElement>('[data-row="0:160"]')?.click();
  });
  await expect(workbench.viewInput(MAIN, "long.txt")).toBeFocused();
  await workbench.tabs(MAIN).first().click();
  await expect.poll(() => search.results().evaluate(({ scrollTop }) => scrollTop)).toBe(3000);
});

test("a line shows in the text of a file that has a preview, with what it is indented by", async ({
  page,
  workbench,
}) => {
  await search.open();
  await search.run("apple");
  await search.rows().first().click();
  await workbench.textBar(MAIN).previewButton.click();
  await expect(page.getByRole("document", { name: "apples.md" })).toBeVisible();
  await workbench.tabs(MAIN).first().click();
  await search.line(3, "An apple a day").click();
  await expect(workbench.viewInput(MAIN, "apples.md")).toBeFocused();
  await page.keyboard.insertText("orange");
  await expect(workbench.viewContent(MAIN, "apples.md").locator(".view-lines")).toContainText(
    "An orange a day",
  );

  await workbench.tabs(MAIN).first().click();
  await search.line(2, "use\\(apple, Apple\\);").click();
  await expect(workbench.viewInput(MAIN, "tree.ts")).toBeFocused();
  await page.keyboard.insertText("plum");
  await expect(workbench.viewContent(MAIN, "tree.ts").locator(".view-lines")).toContainText(
    "use(plum, Apple);",
  );
});

test("a click on a directory shows it in the worktree", async ({ page, workbench }) => {
  await search.open();
  await search.run("apple");
  await search.rows().filter({ hasText: "applesrc" }).click();
  await expect(workbench.panel("Left panel")).toContainText("Worktree");
  await expect(page.locator('[role="treeitem"][data-value="src/apple/"]')).toBeFocused();
  await expect(workbench.panel("Left panel").locator(".worktree-label")).toHaveText([
    ...["docs", "src", "apple", "tree.ts", "pear.ts"],
  ]);
  await expect(workbench.tabs(MAIN)).toHaveText([TITLE]);
});

test("the last search is there after a reload and in other browsers, until its tab closes", async ({
  page,
  browser,
  baseURL,
  workbench,
}) => {
  await search.open();
  await search.advanced().click();
  await search.field("Exclude pattern").fill("*.md");
  await search.field("Exclude pattern").press("Enter");
  await search.run("pear");
  await expect(search.rows()).toHaveCount(2);
  await page.reload();
  await expect(search.rows()).toHaveText(["pear.tssrc", "1const pear = 1;"]);
  await expect(search.field("Search")).toHaveValue("pear");
  await expect(search.excluded()).toHaveText(["*.md"]);

  const context = await browser.newContext({ baseURL });
  const otherPage = await context.newPage();
  const other = new Search(otherPage);
  await new Workbench(otherPage).open();
  await expect(other.rows()).toHaveCount(2);
  await search.run("apple");
  await expect(other.rows()).toHaveCount(4);

  // What was typed stays while the panel shows something else.
  await search.field("Search").fill("draft");
  await workbench.icon("Left panel").click();
  await search.open();
  await expect(search.field("Search")).toHaveValue("draft");

  await workbench.tabs(MAIN).first().click({ button: "middle" });
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await expect(other.results()).toHaveCount(0);
  await context.close();
  await search.field("Search").press("Enter");
  await expect(search.status()).toHaveText("No results");
});

test("the results stay in the panel that their tab was dragged to, and open files in the main section", async ({
  page,
  workbench,
}) => {
  await search.open();
  await search.run("pear");
  await expect(search.rows()).toHaveCount(2);
  await workbench.dragTabOver(MAIN, 0, 0);
  await page.mouse.up();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(2);
  await workbench.closeButton("Bottom panel").click();
  await search.run("const");
  await expect(search.status()).toHaveText("2 results");
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await search.line(1, "const pear = 1;").click();
  await expect(workbench.tabs(MAIN)).toHaveText(["pear.ts"]);
  await expect(search.rows()).toHaveCount(4);
  await expect(search.line(1, "const pear = 1;")).toHaveAttribute("data-opened", "true");

  await workbench.renameTab(
    "Bottom panel",
    (await workbench.viewIds("Bottom panel")).indexOf("search-results"),
    "Pears",
  );
  await expect(page.getByRole("region", { name: "Pears" })).toBeVisible();
});

test("a search that takes long can be stopped, or another one started", async ({ page, repository }) => {
  // A regular expression gives up on a line after a while, so there are many.
  writeFileSync(join(repository, "slow.txt"), `${"a".repeat(100)}b\n`.repeat(200));
  await search.open();
  await search.toggle("Regular expression").click();
  await search.run("^(a+)+$");
  await expect(page.getByRole("status", { name: "Searching" })).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("The search was stopped");

  await search.field("Search").press("Enter");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  await search.run("^a+b$");
  await expect(search.status()).toHaveText("200 results");
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
});

test("a search can be stopped while its answer arrives", async ({ page }) => {
  await holdAnswers(page, "/api/search");
  await page.reload();
  await search.open();
  const answer = page.waitForResponse("**/api/search");
  await search.run("pear");
  await answer;
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("The search was stopped");
});

test("the editor has the focus once what was found is selected, and not before that", async ({
  page,
  repository,
  workbench,
}) => {
  let held = Promise.resolve();
  await page.routeWebSocket(/\/api\/documents/, async (socket) => {
    await held;
    socket.connectToServer();
  });
  // Only connections from after a load go through the route.
  await page.reload();
  writeFileSync(join(repository, "long.txt"), LONG);
  await search.open();
  await search.run("needle");
  const input = workbench.viewInput(MAIN, "long.txt");
  const text = workbench.viewContent(MAIN, "long.txt").locator(".view-lines");
  await search.line(200, "needle 200").click();
  await expect(input).toBeFocused();
  await workbench.tabs(MAIN).first().click();
  await expect(search.line(200, "needle 200")).toBeFocused();

  // The text from before shows right away, but the line can be in another place by now.
  const { promise, resolve: release } = Promise.withResolvers<void>();
  held = promise;
  await search.line(201, "needle 201").click();
  await expect(text).toContainText("needle 200");
  await expect(input).not.toBeFocused();
  release();
  await expect(input).toBeFocused();
  await page.keyboard.insertText("rope");
  await expect(text).toContainText("rope 201");
});
