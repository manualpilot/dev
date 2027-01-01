import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";

function write(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const TYPESCRIPT = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", types: [] },
  }),
  "math.ts": "/** Adds two numbers. */\nexport function add(a: number, b: number) {\n  return a + b;\n}\n",
  "main.ts": 'import { add } from "./math";\n\nconst sum = add(1, 2);\nexport const text = sum.toFixed();\n',
};

/** Finds and drives what the editor shows for a file with a language server. */
function findEditor(page: Page, workbench: Workbench) {
  const lines = workbench.view(MAIN).locator(".view-line");
  return {
    lines,
    open: (name: string) => page.locator(".worktree-label").getByText(name, { exact: true }).click(),
    input: (title: string) => workbench.viewInput(MAIN, title),
    /** The marks below what is wrong. */
    errors: workbench.view(MAIN).locator(".squiggly-error"),
    /** Clicks on a word in the text, by the line that it is in, counting from 0. */
    clickWord: (line: number, word: string) =>
      lines.nth(line).getByText(word, { exact: true }).first().click(),
    hover: page.locator(".monaco-hover:visible"),
    suggestions: page.locator(".suggest-widget .monaco-list-row"),
    message: page.locator(".monaco-editor-overlaymessage"),
  };
}

test("errors show in the text, in every window, until they are fixed", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  write(repository, { ...TYPESCRIPT, "main.ts": "export const text: string = 1;\n" });
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("main.ts");
  await expect(editor.errors).toHaveCount(1);
  await editor.lines.first().getByText("text", { exact: true }).hover();
  await expect(editor.hover).toContainText("Type 'number' is not assignable to type 'string'.");

  const otherPage = await context.newPage();
  const other = new Workbench(otherPage);
  await other.open();
  await expect(findEditor(otherPage, other).errors).toHaveCount(1);
  await other.viewInput(MAIN, "main.ts").press("Control+End");
  await otherPage.keyboard.type("export const other: number = '';");
  await expect(editor.errors).toHaveCount(2);

  // What an agent does in a terminal counts too.
  await expect.poll(() => readFileSync(join(repository, "main.ts"), "utf8")).toContain("other");
  writeFileSync(join(repository, "main.ts"), "export const text = 1;\n");
  await expect(editor.errors).toHaveCount(0);
});

test("a definition opens in its own tab, and there is a way back and forth", async ({
  page,
  repository,
  workbench,
}) => {
  write(repository, TYPESCRIPT);
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("main.ts");
  await expect(editor.input("main.ts")).toBeAttached();
  // It waits for the server, which has only just started.
  await editor.clickWord(2, "add");
  await page.keyboard.press("F12");
  await expect(editor.input("math.ts")).toBeFocused();
  await expect(workbench.tabs(MAIN)).toHaveText(["main.ts", "math.ts"]);
  // The cursor is at the name.
  await page.keyboard.type("x");
  await expect(editor.lines.nth(1)).toContainText("xadd");
  await page.keyboard.press("Control+z");

  await page.keyboard.press("Alt+ArrowLeft");
  await expect(editor.input("main.ts")).toBeFocused();
  // There is nothing before that, and the page stays.
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(editor.input("main.ts")).toBeFocused();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(editor.input("math.ts")).toBeFocused();
});

test("a file outside of the worktree can only be read, and stays open after a reload", async ({
  page,
  repository,
  workbench,
}) => {
  write(repository, TYPESCRIPT);
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("main.ts");
  await editor.clickWord(3, "toFixed");
  await page.keyboard.press("F12");
  const library = editor.input("lib.es5.d.ts");
  await expect(library).toBeFocused();
  await expect(workbench.textBar(MAIN).label).toHaveText(
    /\/language-servers\/typescript-7\.\d+\.\d+\/lib\/lib\.es5\.d\.ts$/,
  );
  await expect(editor.lines.filter({ hasText: "toFixed(" })).toBeVisible();
  await page.keyboard.type("x");
  await expect(editor.message).toContainText("read-only");

  // It goes on from there.
  await editor.lines.filter({ hasText: "toFixed(" }).getByText("string", { exact: true }).hover();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(editor.input("main.ts")).toBeFocused();
  await workbench.tabs(MAIN).last().click();
  await page.reload();
  await expect(library).toBeAttached();
  await expect(editor.lines.filter({ hasText: "toFixed(" })).toBeVisible();
  await workbench.area(MAIN).getByRole("button", { name: "Close lib.es5.d.ts" }).click();
  await expect(workbench.tabs(MAIN)).toHaveText(["main.ts"]);
});

test("references show with the text of files that are not open", async ({ page, repository, workbench }) => {
  write(repository, { ...TYPESCRIPT, "lib/more.ts": 'import { add } from "../math";\nadd(3, 4);\n' });
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("math.ts");
  await editor.clickWord(1, "add");
  await page.keyboard.press("Shift+F12");
  const list = page.locator(".reference-zone-widget .ref-tree .monaco-list-row");
  await expect(list.filter({ hasText: "more.ts" })).toContainText("lib");
  await list.filter({ hasText: "more.ts" }).click();
  await list.filter({ hasText: "add(3, 4);" }).click();
  await expect(page.locator(".reference-zone-widget .preview .view-lines")).toContainText("add(3, 4)");
  await list.filter({ hasText: "add(3, 4);" }).dblclick();
  await expect(editor.input("more.ts")).toBeFocused();
});

test("a new name goes to all files, and can be undone where it was given", async ({
  page,
  repository,
  workbench,
}) => {
  write(repository, TYPESCRIPT);
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("math.ts");
  await editor.clickWord(1, "add");
  await page.keyboard.press("F2");
  const input = page.locator(".rename-input");
  await expect(input).toHaveValue("add");
  await input.fill("plus");
  await input.press("Enter");
  await expect(editor.lines.nth(1)).toContainText("plus");
  await expect.poll(() => readFileSync(join(repository, "main.ts"), "utf8")).toContain("plus(1, 2)");
  await page.keyboard.press("Control+z");
  await expect(editor.lines.nth(1)).toContainText("add");

  await editor.clickWord(2, "return");
  await page.keyboard.press("F2");
  await expect(editor.message).toContainText("This cannot be renamed");
});

test("completions come with documentation and imports", async ({ page, repository, workbench }) => {
  write(repository, { ...TYPESCRIPT, "main.ts": "const sum = 1;\n" });
  write(repository, { "more.ts": "export const ownNumber = 1;\n" });
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("main.ts");
  await editor.input("main.ts").press("Control+End");
  await expect.poll(() => editor.lines.count()).toBe(2);
  await expect(async () => {
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Shift+Home");
    await page.keyboard.type("sum.toFi");
    await expect(editor.suggestions.filter({ hasText: "toFixed" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(editor.suggestions.first()).toContainText("Number.toFixed(");
  await page.keyboard.press("Enter");
  await page.keyboard.type("(");
  await expect(page.locator(".parameter-hints-widget")).toContainText("fixed-point notation");
  await page.keyboard.press("Escape");
  await page.keyboard.press("End");
  await page.keyboard.type(";");
  await page.keyboard.press("Enter");

  await expect(async () => {
    await page.keyboard.press("Shift+Home");
    await page.keyboard.type("ownN");
    await expect(editor.suggestions.filter({ hasText: "ownNumber" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press("Enter");
  await expect(editor.lines.first()).toContainText('import { ownNumber } from "./more";');
});

test("a completion brings its import, also if it is picked before that is there", async ({
  page,
  repository,
  workbench,
}) => {
  write(repository, { ...TYPESCRIPT, "main.ts": "const sum = 1;\n" });
  write(repository, { "more.ts": "export const ownNumber = 1;\n" });
  const { promise: picked, resolve: pick } = Promise.withResolvers<void>();
  await page.route("**/api/language/completion", async (route) => {
    await picked;
    await route.continue();
  });
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("main.ts");
  await editor.input("main.ts").press("Control+End");
  await expect.poll(() => editor.lines.count()).toBe(2);
  await expect(async () => {
    await page.keyboard.press("Shift+Home");
    await page.keyboard.type("ownN");
    await expect(editor.suggestions.filter({ hasText: "ownNumber" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press("Enter");
  await expect(editor.lines.last()).toHaveText("ownNumber");
  pick();
  await expect(editor.lines.first()).toContainText('import { ownNumber } from "./more";');
});

test("a fix for an error can be picked", async ({ page, repository, workbench }) => {
  write(repository, { ...TYPESCRIPT, "main.ts": "export const sum = add(1, 2);\n" });
  write(repository, { "package.json": JSON.stringify({ devDependencies: { typescript: "^5.9.0" } }) });
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("main.ts");
  await expect(editor.errors).toHaveCount(1);
  await editor.clickWord(0, "add");
  await page.keyboard.press("Control+.");
  await page.locator(".action-widget").getByText('Add import from "./math"').click();
  await expect(editor.lines.first()).toContainText('import { add } from "./math";');
  await expect(editor.errors).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(editor.errors).toHaveCount(1);
});

test("a hover cannot load an image", async ({ page, repository, workbench }) => {
  const image = "https://images.example/x.png";
  write(repository, {
    "main.py": `def one():\n    """Text ![a](${image}) ![b][c]\n\n    [c]: ${image}\n    """\n\n\none()\n`,
  });
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await workbench.open();
  const editor = findEditor(page, workbench);
  await editor.open("main.py");
  await editor.lines.first().getByText("one", { exact: true }).hover();
  await expect(editor.hover).toContainText("Text");
  await expect(editor.hover.locator("img")).toHaveCount(0);
  expect(requests.filter((url) => url.startsWith("https://images.example"))).toEqual([]);
});

test.describe("without Rust", () => {
  test.use({ hasRust: false });

  test("the steps to install it show, and a path to it starts the server", async ({
    context,
    page,
    repository,
    root,
    workbench,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    write(repository, {
      "Cargo.toml": '[package]\nname = "x"\nversion = "0.1.0"\n',
      "main.rs": "fn main() {}\n",
    });
    await workbench.open();
    const editor = findEditor(page, workbench);
    await editor.open("main.rs");
    const notice = workbench.view(MAIN).getByRole("region", { name: "Language server" });
    const mark = workbench.view(MAIN).getByRole("button", { name: "Language server" });
    await expect(notice.getByRole("listitem")).toHaveText([
      "Install rustup from https://rustup.rs",
      "rustup default stable",
      "rustup component add rust-src",
    ]);
    await notice.getByRole("button", { name: "Copy rustup default stable" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("rustup default stable");
    await notice.getByRole("button", { name: "Close" }).click();
    await expect(notice).toHaveCount(0);
    await mark.click();

    const input = notice.getByRole("combobox", { name: "Toolchain Path" });
    await input.fill(join(root, "none"));
    await notice.getByRole("button", { name: "Save" }).click();
    await expect(notice).toContainText("There is no");

    // This is enough for the server to start.
    const rust = join(root, "rust");
    write(rust, { "bin/cargo": "#!/bin/sh\nexit 1\n", "bin/rustc": `#!/bin/sh\necho '${rust}'\n` });
    for (const name of ["cargo", "rustc"]) chmodSync(join(rust, "bin", name), 0o755);
    mkdirSync(join(rust, "lib/rustlib"), { recursive: true });
    await input.fill(rust);
    await input.press("Enter");
    // Now only the last step is left.
    await expect(notice.getByRole("listitem")).toHaveCount(0);
    await expect(notice).toContainText("rustup component add rust-src");
    mkdirSync(join(rust, "lib/rustlib/src/rust"), { recursive: true });
    await notice.getByRole("button", { name: "Try Again" }).click();
    await expect(notice).toHaveCount(0);
    await expect(mark).toHaveCount(0);

    const preferences = await workbench.openPreferences();
    await expect(preferences.toolchainInput).toHaveValue(rust);
    expect(existsSync(rust)).toBe(true);
  });
});
