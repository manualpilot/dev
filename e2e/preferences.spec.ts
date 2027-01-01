import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";

/** How long a cursor that blinks shows, and is away, in milliseconds. */
const BLINK_TIME = 600;

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
});

test("the File menu opens the preferences, which can be closed", async ({ page, root, workbench }) => {
  const { modal, categories, worktreeInput, saveButton, closeButton } = await workbench.openPreferences();
  await expect(categories).toHaveText(["Editor", "Git", "Interface", "Rust", "Terminal"]);
  await expect(categories.first()).toHaveAttribute("aria-current", "true");
  await expect(worktreeInput).toHaveValue(join(root, "config/mp-dev/worktrees"));
  await expect(saveButton).toBeDisabled();
  await closeButton.click();
  await expect(modal).toHaveCount(0);
  await workbench.openPreferences();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});

test("a category jumps to its settings, and shows when the list is there", async ({ workbench }) => {
  const { modal, categories, section } = await workbench.openPreferences();
  const list = modal.locator(".preferences-list");
  const current = modal.getByRole("navigation").locator("[aria-current]");
  await expect(modal.getByRole("heading", { level: 3 })).toHaveText([
    "Editor",
    "Git",
    "Interface",
    "Rust",
    "Terminal",
  ]);
  /** How far down in the list the settings start. */
  const top = async (name: string) =>
    // Without the sign, as there also is a -0.
    Math.abs(
      Math.round(((await section(name).boundingBox())?.y ?? 0) - ((await list.boundingBox())?.y ?? 0)),
    );
  for (const name of ["Terminal", "Git", "Interface", "Editor"]) {
    await categories.filter({ hasText: name }).click();
    await expect.poll(() => top(name)).toBe(0);
    await expect(current).toHaveText([name]);
  }
  await list.evaluate((list) => list.scrollTo({ top: list.scrollHeight }));
  await expect(current).toHaveText(["Terminal"]);
  await list.evaluate((list) => list.scrollTo({ top: 0 }));
  await expect(current).toHaveText(["Editor"]);
});

test("the search leaves the settings that have all of its words", async ({ workbench }) => {
  const { modal, categories, searchInput, section, worktreeInput, terminalFontInput, wordWrapInput } =
    await workbench.openPreferences();
  const list = modal.locator(".preferences-list");
  const settings = list.locator("label").filter({ visible: true });
  await expect(searchInput).toBeFocused();
  await expect(wordWrapInput).toBeVisible();
  const count = await settings.count();
  await worktreeInput.fill("/not/saved");
  await categories.filter({ hasText: "Terminal" }).click();

  await searchInput.fill("FONT");
  await expect(categories).toHaveText(["Editor", "Interface", "Terminal"]);
  const fontSettings = ["Font", "Font Size", "Font Weight"];
  await expect(settings).toHaveText([...fontSettings, ...fontSettings, ...fontSettings]);
  await expect(section("Git")).toBeHidden();
  await searchInput.fill(" font  term");
  await expect(categories).toHaveText(["Terminal"]);
  await expect(settings).toHaveText(fontSettings);
  await expect(terminalFontInput).toBeVisible();
  await searchInput.fill("git");
  await expect(settings).toHaveText(["Default Worktree Path"]);
  await searchInput.fill("nothing");
  await expect(categories).toHaveCount(0);
  await expect(settings).toHaveCount(0);

  await searchInput.fill("");
  await expect(categories).toHaveText(["Editor", "Git", "Interface", "Rust", "Terminal"]);
  await expect(categories.first()).toHaveAttribute("aria-current", "true");
  await expect(settings).toHaveCount(count);
  await expect(worktreeInput).toHaveValue("/not/saved");
});

test("the editor shows whitespace and wraps lines as in the preferences", async ({ page, workbench }) => {
  await workbench.addTab("Main section", 1);
  await page.keyboard.type(`a  b ${"word ".repeat(60)}`);
  const editor = workbench.view("Main section");
  const lines = editor.locator(".view-line");
  const whitespace = editor.locator(".view-overlays svg path");
  await expect(lines).not.toHaveCount(1);
  await expect(whitespace).not.toHaveCount(0);

  const { modal, categories, searchInput, whitespaceInput, wordWrapInput, wordWrapLimitInput } =
    await workbench.openPreferences();
  const pick = async (input: typeof wordWrapInput, name: string) => {
    await input.click();
    await page.getByRole("option", { name, exact: true }).click();
    await expect(input).toHaveValue(name);
  };
  await expect(whitespaceInput).toHaveValue("All");
  await pick(whitespaceInput, "None");
  await expect(whitespace).toHaveCount(0);

  await expect(wordWrapInput).toHaveValue("Editor Width");
  await expect(wordWrapLimitInput).toBeHidden();
  await pick(wordWrapInput, "Off");
  await expect(lines).toHaveCount(1);
  await expect(wordWrapLimitInput).toBeHidden();
  await searchInput.fill("limit");
  await expect(categories).toHaveCount(0);
  await searchInput.fill("");
  await pick(wordWrapInput, "Editor Width up to Limit");
  await expect(wordWrapLimitInput).toBeVisible();
  await pick(wordWrapInput, "Limit");
  await expect(wordWrapLimitInput).toHaveValue("80");
  // 305 characters.
  await expect(lines).toHaveCount(4);
  await wordWrapLimitInput.fill("160");
  await wordWrapLimitInput.press("Enter");
  await expect(lines).toHaveCount(2);
  // It goes back to the one before.
  await wordWrapLimitInput.fill("");
  await wordWrapLimitInput.blur();
  await expect(wordWrapLimitInput).toHaveValue("160");
  await wordWrapLimitInput.fill("40");
  await wordWrapLimitInput.blur();
  await expect(lines).toHaveCount(8);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);

  // It is the same after a reload.
  await page.reload();
  await expect(lines).toHaveCount(8);
  await expect(whitespace).toHaveCount(0);
  await workbench.openPreferences();
  await expect(whitespaceInput).toHaveValue("None");
  await expect(wordWrapInput).toHaveValue("Limit");
  await expect(wordWrapLimitInput).toHaveValue("40");
});

test("the modal says so when the server does not save the limit for lines", async ({ page, workbench }) => {
  const { modal, wordWrapInput, wordWrapLimitInput } = await workbench.openPreferences();
  await wordWrapInput.click();
  await page.getByRole("option", { name: "Editor Width up to Limit" }).click();
  await page.route("**/api/preferences/**", (route) => route.abort());
  await wordWrapLimitInput.fill("100");
  await wordWrapLimitInput.press("Enter");
  await expect(modal.getByRole("alert")).toHaveText("The server could not save this");
  await page.unroute("**/api/preferences/**");
  await wordWrapLimitInput.press("Enter");
  await expect(modal.getByRole("alert")).toHaveCount(0);
});

test("new worktrees go in the directory from the preferences", async ({ page, root, workbench }) => {
  const { modal, worktreeInput, saveButton } = await workbench.openPreferences();
  const directory = join(root, "trees");
  await worktreeInput.fill(`${directory}/`);
  await saveButton.click();
  // As the server has saved it.
  await expect(worktreeInput).toHaveValue(directory);
  await expect(worktreeInput).toBeFocused();
  await expect(saveButton).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);

  await workbench.newSessionButton().click();
  await workbench.newSession().branchInput.fill("a");
  await expect(workbench.newSession().worktreeInput).toHaveValue(join(directory, "e2e-a"));

  await page.reload();
  await workbench.openPreferences();
  await expect(worktreeInput).toHaveValue(directory);
});

test("a path that is not complete is not saved", async ({ page, root, workbench }) => {
  const { modal, worktreeInput } = await workbench.openPreferences();
  await worktreeInput.fill("trees");
  await worktreeInput.press("Enter");
  await expect(worktreeInput).toHaveAccessibleDescription("Enter the full path, starting with / or ~");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await workbench.openPreferences();
  await expect(worktreeInput).toHaveValue(join(root, "config/mp-dev/worktrees"));
});

test("the modal says so when the server fails", async ({ page, workbench }) => {
  const { modal, worktreeInput, saveButton, closeButton } = await workbench.openPreferences();
  await expect(worktreeInput).toBeVisible();
  await page.route("**/api/preferences**", (route) => route.abort());
  await page.route("**/api/preferences/**", (route) => route.abort());
  await worktreeInput.fill("/srv");
  await saveButton.click();
  await expect(worktreeInput).toHaveAccessibleDescription("The server could not save this");
  await closeButton.click();
  await expect(modal).toHaveCount(0);
  await workbench.openPreferences();
  await expect(modal.getByRole("alert")).toHaveText("The server did not send the preferences");
});

test("the cursor in the terminal looks as in the preferences", async ({ page, workbench }) => {
  await workbench.addTab("Bottom panel", 1);
  const terminal = workbench.viewInput("Bottom panel", "Terminal 1");
  const canvas = workbench.view("Bottom panel").locator("canvas").filter({ visible: true });
  const look = async () => {
    await terminal.focus();
    return (await canvas.screenshot()).toString("base64");
  };
  /** Waits until it looks the same for a while. */
  const settle = async () => {
    let last = await look();
    await expect
      .poll(async () => {
        const before = last;
        await page.waitForTimeout(700);
        last = await look();
        return last === before;
      })
      .toBe(true);
    return last;
  };

  const { modal, cursorStyleInput, cursorBlinkSwitch } = await workbench.openPreferences();
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
  };
  await expect(cursorStyleInput).toHaveValue("Bar");
  await expect(cursorBlinkSwitch).toBeChecked();
  await cursorBlinkSwitch.click();
  await expect(cursorBlinkSwitch).not.toBeChecked();
  await close();
  const looks = [await settle()];
  await workbench.openPreferences();
  for (const style of ["Block", "Underline"]) {
    await cursorStyleInput.click();
    await page.getByRole("option", { name: style }).click();
    await expect(cursorStyleInput).toHaveValue(style);
    await close();
    looks.push(await settle());
    await workbench.openPreferences();
  }
  expect(new Set(looks).size).toBe(3);

  // It is the same after a reload.
  await page.reload();
  await expect(canvas).toBeVisible();
  await expect.poll(look).toBe(looks[2]);

  await workbench.openPreferences();
  await expect(cursorStyleInput).toHaveValue("Underline");
  await cursorBlinkSwitch.click();
  await expect(cursorBlinkSwitch).toBeChecked();
  await close();
  // It goes away and comes back. The time stands still during a look, as slow ones could all be while it is away.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  const lookLater = async () => {
    await page.clock.runFor(BLINK_TIME);
    return look();
  };
  await expect.poll(lookLater).not.toBe(looks[2]);
  await expect.poll(lookLater).toBe(looks[2]);
});

test("the cursor in a terminal without the focus looks as in the preferences", async ({
  page,
  workbench,
}) => {
  await workbench.addTab("Bottom panel", 1);
  const terminal = workbench.viewInput("Bottom panel", "Terminal 1");
  const canvas = workbench.view("Bottom panel").locator("canvas").filter({ visible: true });
  const look = async () => (await canvas.screenshot()).toString("base64");
  const { modal, cursorBlinkSwitch, unfocusedCursorStyleInput } = await workbench.openPreferences();
  await cursorBlinkSwitch.click();
  await expect(cursorBlinkSwitch).not.toBeChecked();
  await expect(unfocusedCursorStyleInput).toHaveValue("Bar");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);

  // Restty takes the focus for granted after a key.
  await terminal.focus();
  await page.keyboard.type("a");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(700);
  const focused = await look();
  await terminal.blur();
  await page.waitForTimeout(700);
  // Both are a bar.
  expect(await look()).toBe(focused);

  const looks = [focused];
  for (const style of ["Block", "Underline", "Outline"]) {
    await workbench.openPreferences();
    await unfocusedCursorStyleInput.click();
    await page.getByRole("option", { name: style }).click();
    await expect(unfocusedCursorStyleInput).toHaveValue(style);
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await terminal.focus();
    await expect.poll(look).toBe(focused);
    await terminal.blur();
    await page.waitForTimeout(700);
    looks.push(await look());
  }
  expect(new Set(looks).size).toBe(4);
});

test("the modal says so when the server does not save the cursor", async ({ page, workbench }) => {
  const { modal, cursorBlinkSwitch } = await workbench.openPreferences();
  await page.route("**/api/preferences/**", (route) => route.abort());
  await cursorBlinkSwitch.click();
  await expect(modal.getByRole("alert")).toHaveText("The server could not save this");
  await expect(cursorBlinkSwitch).toBeChecked();
});

test("the fonts are those of the preferences, and come from the server", async ({ page, workbench }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await workbench.open();
  await workbench.addTab("Bottom panel", 1);
  await workbench.addTab("Main section", 1);
  const lines = workbench.view("Main section").locator(".view-lines");
  const canvas = workbench.view("Bottom panel").locator("canvas").filter({ visible: true });
  await expect(page.locator("body")).toHaveCSS("font-family", /^Roboto,/);
  await expect(lines).toHaveCSS("font-family", /^"JetBrains Mono"/);
  await expect(canvas).toBeVisible();

  const { modal, interfaceFontInput, editorFontInput, terminalFontInput } = await workbench.openPreferences();
  await expect(interfaceFontInput).toHaveValue("Roboto");
  await expect(editorFontInput).toHaveValue("JetBrains Mono");
  await expect(terminalFontInput).toHaveValue("JetBrains Mono");

  const options = page.getByRole("option");
  await interfaceFontInput.click();
  await expect(options).toHaveText(["Roboto", "IBM Plex Sans", "Fira Sans", "Noto Sans"]);
  await options.filter({ hasText: "IBM Plex Sans" }).click();
  await expect(page.locator("body")).toHaveCSS("font-family", /^"IBM Plex Sans"/);

  const monospace = [
    ...["Roboto Mono", "IBM Plex Mono", "Fira Code", "Noto Sans Mono"],
    ...["JetBrains Mono", "Cascadia Code"],
  ];
  await editorFontInput.click();
  await expect(options).toHaveText(monospace);
  await options.filter({ hasText: "Cascadia Code" }).click();
  await expect(lines).toHaveCSS("font-family", /^"Cascadia Code"/);

  await terminalFontInput.click();
  await expect(options).toHaveText(monospace);
  const loaded = page.waitForResponse(/FiraCode-Regular/);
  await options.filter({ hasText: "Fira Code" }).click();
  expect((await loaded).ok()).toBe(true);
  await expect(terminalFontInput).toHaveValue("Fira Code");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);

  // All is the same after a reload.
  await page.reload();
  await expect(page.locator("body")).toHaveCSS("font-family", /^"IBM Plex Sans"/);
  await expect(lines).toHaveCSS("font-family", /^"Cascadia Code"/);
  await workbench.openPreferences();
  await expect(terminalFontInput).toHaveValue("Fira Code");
  const { origin } = new URL(page.url());
  expect(requests.filter((url) => /^http/.test(url) && new URL(url).origin !== origin)).toEqual([]);
});

test("the interface has the size and the weight from the preferences", async ({ page, workbench }) => {
  const tab = workbench.tabs("Main section").first();
  const bar = workbench.bar("top");
  const height = async () => (await bar.boundingBox())?.height;
  await workbench.addTab("Main section", 1);
  await expect(tab).toHaveCSS("font-size", "14px");
  await expect(tab).toHaveCSS("font-weight", "400");
  expect(await height()).toBe(36);

  const { modal, fontSizeInput, fontWeightInput } = await workbench.openPreferences();
  const [sizeInput, weightInput] = [fontSizeInput("Interface"), fontWeightInput("Interface")];
  await expect(sizeInput).toHaveValue("14");
  await expect(weightInput).toHaveValue("Regular");
  await sizeInput.fill("7");
  await sizeInput.press("Enter");
  await expect(sizeInput).toHaveValue("10");
  await expect(tab).toHaveCSS("font-size", "10px");
  await sizeInput.fill("20");
  await sizeInput.blur();
  await expect(tab).toHaveCSS("font-size", "20px");
  // It is too large, and not there at all.
  await sizeInput.press("End");
  await page.keyboard.type("0");
  await expect(sizeInput).toHaveValue("20");
  await weightInput.click();
  await expect(page.getByRole("option")).toHaveText(["Regular", "Medium", "Semi Bold", "Bold"]);
  await page.getByRole("option", { name: "Medium" }).click();
  await expect(tab).toHaveCSS("font-weight", "500");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  // What is around the text grows along with it.
  expect(await height()).toBeCloseTo((36 * 20) / 14, 0);

  await page.reload();
  await expect(tab).toHaveCSS("font-size", "20px");
  await expect(tab).toHaveCSS("font-weight", "500");
  // The editor has its own.
  const lines = workbench.view("Main section").locator(".view-lines");
  await expect(lines).toHaveCSS("font-size", "14px");
  await expect(lines).toHaveCSS("font-weight", "400");
});

test("the editor has the size and the weight from the preferences", async ({ page, workbench }) => {
  await workbench.addTab("Main section", 1);
  const lines = workbench.view("Main section").locator(".view-lines");
  await expect(lines).toHaveCSS("font-size", "14px");
  await expect(lines).toHaveCSS("font-weight", "400");

  const { fontSizeInput, fontWeightInput } = await workbench.openPreferences();
  const [sizeInput, weightInput] = [fontSizeInput("Editor"), fontWeightInput("Editor")];
  await sizeInput.fill("20");
  await sizeInput.press("Enter");
  await expect(lines).toHaveCSS("font-size", "20px");
  const loaded = page.waitForResponse(/JetBrainsMono-SemiBold\b/);
  await weightInput.click();
  await page.getByRole("option", { name: "Semi Bold" }).click();
  expect((await loaded).ok()).toBe(true);
  await expect(lines).toHaveCSS("font-weight", "600");

  await page.reload();
  await expect(lines).toHaveCSS("font-size", "20px");
  await expect(lines).toHaveCSS("font-weight", "600");
  await expect(page.locator("body")).toHaveCSS("font-weight", "400");
});

test("the terminal has the size and the weight from the preferences", async ({ page, root, workbench }) => {
  await workbench.addTab("Bottom panel", 1);
  const terminal = workbench.viewInput("Bottom panel", "Terminal 1");
  const canvas = workbench.view("Bottom panel").locator("canvas").filter({ visible: true });
  await expect(canvas).toBeVisible();
  let count = 0;
  /** How many characters fit in a line, as the shell knows it. */
  const readColumns = async () => {
    const file = join(root, `columns-${count++}`);
    await terminal.focus();
    await page.keyboard.type(`tput cols > ${file}`);
    await page.keyboard.press("Enter");
    await expect.poll(() => existsSync(file) && readFileSync(file, "utf8")).toMatch(/^\d+\n$/);
    return Number(readFileSync(file, "utf8"));
  };
  const before = await readColumns();

  const { modal, fontSizeInput, fontWeightInput } = await workbench.openPreferences();
  const [sizeInput, weightInput] = [fontSizeInput("Terminal"), fontWeightInput("Terminal")];
  await sizeInput.fill("28");
  await sizeInput.press("Enter");
  const loaded = page.waitForResponse(/JetBrainsMono-Medium\b/);
  await weightInput.click();
  await page.getByRole("option", { name: "Medium" }).click();
  expect((await loaded).ok()).toBe(true);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(canvas).toBeVisible();
  await expect.poll(readColumns).toBeLessThan(before * 0.6);

  await page.reload();
  await workbench.openPreferences();
  await expect(sizeInput).toHaveValue("28");
  await expect(weightInput).toHaveValue("Medium");
});

test("the modal says so when the server does not save a font", async ({ page, workbench }) => {
  const { modal, interfaceFontInput } = await workbench.openPreferences();
  await page.route("**/api/preferences/**", (route) => route.abort());
  await interfaceFontInput.click();
  await page.getByRole("option", { name: "Fira Sans" }).click();
  await expect(modal.getByRole("alert")).toHaveText("The server could not save this");
  await expect(interfaceFontInput).toHaveValue("Roboto");
});

test("the page also shows without the preferences", async ({ page, workbench }) => {
  await page.route("**/api/preferences", (route) => route.abort());
  await workbench.open();
  await expect(page.locator("body")).toHaveCSS("font-family", /^Roboto,/);
});
