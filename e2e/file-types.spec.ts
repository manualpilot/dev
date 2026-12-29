import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";
const BLUE = "rgb(0, 0, 255)";

test.beforeEach(async ({ repository, workbench }) => {
  mkdirSync(join(repository, "src"));
  writeFileSync(join(repository, "src/script"), "const a = 1;");
  writeFileSync(join(repository, "app.ts"), "const a = 1;");
  await workbench.open();
});

function openFile(page: Page, name: string) {
  return page.locator(".worktree-label").getByText(name, { exact: true }).click();
}

/** The color of the word "const" in the main section. */
function readColor(workbench: Workbench) {
  return workbench
    .view(MAIN)
    .locator(".view-lines span span")
    .getByText(/^const/)
    .first()
    .evaluate((element) => getComputedStyle(element).color);
}

test("a file has the type that was picked, in every window and session, until its own is picked", async ({
  context,
  page,
  workbench,
}) => {
  const { label, typeButton, typeOptions, pickType } = workbench.textBar(MAIN);
  await openFile(page, "app.ts");
  await expect(typeButton).toHaveText("TypeScript");
  await openFile(page, "src");
  await openFile(page, "script");
  await expect(label).toHaveText("src/script");
  await expect(typeButton).toHaveText("Plain Text");
  expect(await readColor(workbench)).not.toBe(BLUE);
  const other = new Workbench(await context.newPage());
  await other.open();
  await expect(other.textBar(MAIN).typeButton).toHaveText("Plain Text");

  await pickType("JavaScript");
  await expect(typeOptions).toHaveCount(0);
  // It goes on with the text, which is the same one.
  await expect(workbench.viewInput(MAIN, "script")).toBeFocused();
  await page.keyboard.type("x");
  await page.keyboard.press("Control+z");
  for (const viewer of [workbench, other]) {
    await expect(viewer.textBar(MAIN).typeButton).toHaveText("JavaScript");
    await expect.poll(() => readColor(viewer)).toBe(BLUE);
  }
  await page.reload();
  await expect(typeButton).toHaveText("JavaScript");
  await expect.poll(() => readColor(workbench)).toBe(BLUE);

  // The other session has the same path in a worktree of its own.
  await workbench.addSession("other");
  await workbench.addBuffer();
  await page.keyboard.type("const b = 2;");
  await page.keyboard.press("Control+s");
  await workbench.saveBuffer().pathInput.fill("src/script");
  await page.keyboard.press("Enter");
  await expect(label).toHaveText("src/script");
  await expect(typeButton).toHaveText("JavaScript");
  await expect.poll(() => readColor(workbench)).toBe(BLUE);
  await pickType("Plain Text");
  await expect(other.textBar(MAIN).typeButton).toHaveText("Plain Text");
  await expect.poll(() => readColor(other)).not.toBe(BLUE);
});

test("the list of types can be searched and used with the keyboard", async ({ page, workbench }) => {
  const { typeButton, typeOptions, searchInput } = workbench.textBar(MAIN);
  await openFile(page, "app.ts");
  await typeButton.focus();
  await page.keyboard.press("Enter");
  await expect(searchInput).toBeFocused();
  await expect(typeOptions.and(page.locator("[data-combobox-active]"))).toHaveText("TypeScript");
  await expect(typeOptions.and(page.locator("[data-combobox-active]"))).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(typeOptions).toHaveCount(0);
  await expect(typeButton).toBeFocused();
  await expect(typeButton).toHaveText("TypeScript");

  await page.keyboard.press("Enter");
  await expect(searchInput).toBeFocused();
  await page.keyboard.type("json w");
  await expect(typeOptions).toHaveText(["JSON with Comments"]);
  await page.keyboard.press("Enter");
  await expect(typeButton).toHaveText("JSON with Comments");
  await expect(workbench.viewInput(MAIN, "app.ts")).toBeFocused();
  await expect(workbench.view(MAIN).locator(".view-lines")).toHaveText("const a = 1;");

  // It is not in the way of what is clicked next.
  await typeButton.click();
  await expect(searchInput).toHaveValue("");
  await typeButton.click();
  await expect(typeOptions).toHaveCount(0);
  await typeButton.click();
  await expect(searchInput).toBeFocused();
  await workbench.view(MAIN).locator(".view-lines").click();
  await expect(typeOptions).toHaveCount(0);
  await expect(workbench.viewInput(MAIN, "app.ts")).toBeFocused();
});

test("a buffer has its name in the bar, and keeps its type in a file without one", async ({
  context,
  page,
  workbench,
}) => {
  const { label, typeButton, pickType } = workbench.textBar(MAIN);
  const name = await workbench.addBuffer();
  await page.keyboard.type("const a = 1;");
  await expect(label).toHaveText(name);
  await expect(typeButton).toHaveText("Plain Text");
  await pickType("TypeScript");
  await expect.poll(() => readColor(workbench)).toBe(BLUE);
  await workbench.renameTab(MAIN, 0, "mine");
  await expect(label).toHaveText("mine");
  const other = new Workbench(await context.newPage());
  await other.open();
  await page.reload();
  for (const viewer of [workbench, other]) {
    await expect(viewer.textBar(MAIN).typeButton).toHaveText("TypeScript");
    await expect.poll(() => readColor(viewer)).toBe(BLUE);
  }

  const save = async (path: string) => {
    await workbench.viewInput(MAIN, "mine").focus();
    await page.keyboard.press("Control+s");
    await workbench.saveBuffer().pathInput.fill(path);
    await page.keyboard.press("Enter");
    await expect(label).toHaveText(path);
  };
  await save("notes");
  await expect(typeButton).toHaveText("TypeScript");
  await expect.poll(() => readColor(workbench)).toBe(BLUE);
  // A file keeps it with another name, unless that says what it is.
  await workbench.renameTab(MAIN, 0, "others");
  await expect(typeButton).toHaveText("TypeScript");
  await workbench.renameTab(MAIN, 0, "others.json");
  await expect(typeButton).toHaveText("JSON");

  await workbench.addBuffer();
  await workbench.renameTab(MAIN, 1, "mine");
  await pickType("YAML");
  await save("last.json");
  await expect(typeButton).toHaveText("JSON");
});
