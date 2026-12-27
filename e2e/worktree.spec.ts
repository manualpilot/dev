import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";
import { git } from "../packages/server/src/test-repository.ts";
import { controlConnection, expect, test, Workbench } from "./fixtures.ts";

const PANEL = "Left panel";
const TOP = ["docs", "src", ".gitignore", "README.md"];
const WITH_SRC = ["docs", "src", "server", "web", "index.ts", ".gitignore", "README.md"];

test.beforeEach(async ({ repository, workbench }) => {
  const files = [
    "src/server/api.ts",
    "src/web/app.tsx",
    "src/index.ts",
    "docs/a.md",
    ".gitignore",
    "README.md",
  ];
  for (const file of files) {
    mkdirSync(dirname(join(repository, file)), { recursive: true });
    writeFileSync(join(repository, file), "");
  }
  git(repository, "add", ".");
  git(repository, "commit", "--message=Files");
  await workbench.open();
});

/** The files that show, from top to bottom. */
function rows(workbench: Workbench) {
  return workbench.panel(PANEL).getByRole("tree", { name: "Files" }).locator(".worktree-label");
}

function row(workbench: Workbench, name: string) {
  return rows(workbench).filter({ hasText: name });
}

/** Expects the files that show to have these icons, from top to bottom, and all of them to be there. */
async function expectIcons(workbench: Workbench, names: string[]) {
  const icons = rows(workbench).locator("img");
  const read = () =>
    icons.evaluateAll((images: HTMLImageElement[]) =>
      images.map((image) => (image.naturalWidth > 0 ? image.src.replace(/.*\//, "") : "")),
    );
  await expect.poll(read).toEqual(names);
}

/** Expects a directory, or a file, to have the focus. */
async function expectFocused(page: Page, path: string) {
  await expect(page.locator(`[role="treeitem"][data-value="${path}"]`)).toBeFocused();
}

test("the panel has the files of the worktree, and a click opens or closes a directory", async ({
  workbench,
}) => {
  await expect(workbench.panel(PANEL)).toContainText("Worktree");
  await expect(rows(workbench)).toHaveText(TOP);

  await row(workbench, "src").click();
  await expect(rows(workbench)).toHaveText(WITH_SRC);
  await row(workbench, "web").click();
  await expect(rows(workbench)).toHaveText(WITH_SRC.toSpliced(4, 0, "app.tsx"));

  // The directories in it stay open for when it opens again.
  await row(workbench, "src").click();
  await expect(rows(workbench)).toHaveText(TOP);
  await row(workbench, "src").click();
  await expect(rows(workbench)).toHaveText(WITH_SRC.toSpliced(4, 0, "app.tsx"));
});

test("every file and directory has the icon for what it is", async ({ page, repository, workbench }) => {
  await expectIcons(workbench, [
    "folder_type_docs",
    "folder_type_src",
    "file_type_git",
    "file_type_markdown",
  ]);
  await row(workbench, "docs").click();
  await expectIcons(workbench, [
    "folder_type_docs_opened",
    "file_type_markdown",
    "folder_type_src",
    "file_type_git",
    "file_type_markdown",
  ]);
  await row(workbench, "docs").click();

  for (const file of ["AGENTS.md", "other"]) writeFileSync(join(repository, file), "");
  const icons = ["folder_type_docs", "folder_type_src", "file_type_git"];
  await expectIcons(workbench, [...icons, "file_type_light_agents", "default_file", "file_type_markdown"]);
  await page.emulateMedia({ colorScheme: "dark" });
  await expectIcons(workbench, [...icons, "file_type_agents", "default_file", "file_type_markdown"]);
});

test("the files and directories that Git ignores are dim, as they are now", async ({
  repository,
  workbench,
}) => {
  /** Expects only these files to be dim, with their icons. */
  const expectDim = async (names: string[]) => {
    const read = () =>
      rows(workbench).evaluateAll((labels) =>
        labels
          .filter((label) =>
            [...label.children].every((child) => Number(getComputedStyle(child).opacity) < 1),
          )
          .map((label) => label.textContent),
      );
    await expect.poll(read).toEqual(names);
  };
  await expect(rows(workbench)).toHaveText(TOP);
  await expectDim([]);

  mkdirSync(join(repository, "dist"));
  for (const file of ["dist/app.js", "src/a.log"]) writeFileSync(join(repository, file), "");
  writeFileSync(join(repository, ".gitignore"), "dist/\n*.log\n");
  await expectDim(["dist"]);
  await row(workbench, "dist").click();
  await row(workbench, "src").click();
  await expectDim(["dist", "app.js", "a.log"]);
  git(repository, "add", "--force", "src/a.log");
  await expectDim(["dist", "app.js"]);
});

test("new files are green and modified ones yellow until they are committed, and so are their directories", async ({
  repository,
  workbench,
}) => {
  const name = (file: string) => row(workbench, file).getByText(file, { exact: true });
  const readColor = (file: string) => name(file).evaluate((element) => getComputedStyle(element).color);
  await expect(name("README.md")).toBeVisible();
  const usual = await readColor("README.md");
  writeFileSync(join(repository, "new.txt"), "");
  writeFileSync(join(repository, "README.md"), "text");
  writeFileSync(join(repository, "docs/b.md"), "");
  writeFileSync(join(repository, "src/web/new.tsx"), "");
  writeFileSync(join(repository, "src/index.ts"), "text");
  await expect(name("docs")).toHaveCSS("color", "rgb(47, 158, 68)");
  await expect(name("src")).toHaveCSS("color", "color(srgb 0.543137 0.543137 0.133333)");
  await expect(name("new.txt")).toHaveCSS("color", "rgb(47, 158, 68)");
  await expect(name("README.md")).toHaveCSS("color", "rgb(230, 119, 0)");
  expect(await readColor(".gitignore")).toBe(usual);

  git(repository, "add", ".");
  git(repository, "commit", "--message=Changes");
  await expect(name("new.txt")).toHaveCSS("color", usual);
  await expect(name("README.md")).toHaveCSS("color", usual);
  await expect(name("src")).toHaveCSS("color", usual);
});

test("the arrow keys go through the files, and open and close directories", async ({ page, workbench }) => {
  await row(workbench, "docs").click();
  await expect(rows(workbench)).toHaveText(["docs", "a.md", "src", ".gitignore", "README.md"]);
  await page.keyboard.press("ArrowLeft");
  await expect(rows(workbench)).toHaveText(TOP);
  await page.keyboard.press("ArrowDown");
  await expectFocused(page, "src/");
  await page.keyboard.press("ArrowRight");
  await expect(rows(workbench)).toHaveText(WITH_SRC);
  await page.keyboard.press("ArrowRight");
  await expectFocused(page, "src/server/");
  await page.keyboard.press("ArrowLeft");
  await expectFocused(page, "src/");
});

test("directories stay open after another view, a reload and in another window", async ({
  context,
  page,
  workbench,
}) => {
  await row(workbench, "src").click();
  await expect(rows(workbench)).toHaveText(WITH_SRC);
  await workbench.icon(PANEL, 2).click();
  await expect(rows(workbench)).toHaveCount(0);
  await workbench.icon(PANEL, 1).click();
  await expect(rows(workbench)).toHaveText(WITH_SRC);
  await page.reload();
  await expect(rows(workbench)).toHaveText(WITH_SRC);

  const other = await context.newPage();
  await other.goto(page.url());
  await other.locator(".worktree-label").filter({ hasText: "docs" }).click();
  await expect(rows(workbench)).toHaveText(WITH_SRC.toSpliced(1, 0, "a.md"));
});

test("every session has the files of its own worktree, and its own open directories", async ({
  root,
  workbench,
}) => {
  await row(workbench, "src").click();
  await expect(rows(workbench)).toHaveText(WITH_SRC);
  await workbench.addSession("other");
  await expect(rows(workbench)).toHaveText(TOP);

  const worktree = join(root, "config/mp-develop/worktrees/e2e-other");
  writeFileSync(join(worktree, "only-here"), "");
  await row(workbench, "docs").click();
  await expect(rows(workbench)).toHaveText(["docs", "a.md", "src", ".gitignore", "only-here", "README.md"]);
  await workbench.sessions().nth(0).click();
  await expect(rows(workbench)).toHaveText(WITH_SRC);
});

test("changes to the files show right away, in every window", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  await row(workbench, "src").click();
  await expect(rows(workbench)).toHaveText(WITH_SRC);
  const other = new Workbench(await context.newPage());
  await other.open();
  await expect(rows(other)).toHaveText(WITH_SRC);

  await page.locator('[role="treeitem"][data-value="src/web/"]').focus();
  writeFileSync(join(repository, "src/new.ts"), "");
  rmSync(join(repository, "docs"), { recursive: true });
  for (const viewer of [workbench, other]) {
    await expect(rows(viewer)).toHaveText([
      "src",
      "server",
      "web",
      "index.ts",
      "new.ts",
      ".gitignore",
      "README.md",
    ]);
  }
  await expectFocused(page, "src/web/");

  git(repository, "stash", "--include-untracked");
  for (const viewer of [workbench, other]) await expect(rows(viewer)).toHaveText(WITH_SRC);
});

test("a directory or worktree that the server cannot read says so, until it can", async ({
  repository,
  workbench,
}) => {
  test.skip(process.getuid?.() === 0, "the superuser can read everything");
  chmodSync(join(repository, "docs"), 0);
  await row(workbench, "docs").click();
  await expect(rows(workbench)).toHaveText(TOP.toSpliced(1, 0, "The server could not read this directory"));
  chmodSync(join(repository, "docs"), 0o755);
  await expect(rows(workbench)).toHaveText(TOP.toSpliced(1, 0, "a.md"));

  renameSync(repository, `${repository}-away`);
  await expect(workbench.panel(PANEL).getByRole("alert")).toHaveText(
    "The server could not read the worktree",
  );
  renameSync(`${repository}-away`, repository);
  await expect(rows(workbench)).toHaveText(TOP.toSpliced(1, 0, "a.md"));
});

test("the files stay while the server cannot be reached, and are up to date after that", async ({
  page,
  repository,
  workbench,
}) => {
  const connection = await controlConnection(page);
  await page.reload();
  await expect(rows(workbench)).toHaveText(TOP);
  connection.lose();
  const warning = page.getByRole("dialog", { name: "Disconnected" });
  await expect(warning).toBeVisible();
  writeFileSync(join(repository, "new"), "");
  await expect(workbench.panel(PANEL).locator(".worktree-label")).toHaveText(TOP);
  connection.restore();
  await expect(warning).toHaveCount(0);
  await expect(rows(workbench)).toHaveText(TOP.toSpliced(3, 0, "new"));
});

test("a long name does not make the panel scroll sideways", async ({ repository, workbench }) => {
  writeFileSync(join(repository, `${"long-name-".repeat(12)}.ts`), "");
  await expect(rows(workbench)).toHaveCount(5);
  const body = workbench.panel(PANEL).locator(".panel-body");
  expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});
