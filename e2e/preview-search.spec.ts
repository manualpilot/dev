import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, SHELL, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";

/** Text that is higher than the view. */
const FILLER = Array.from({ length: 60 }, (_, index) => `Line ${index + 1}\n`).join("\n");

/** Finds and drives the bar that searches a preview, and what it shows there. */
class PreviewSearch {
  constructor(private readonly page: Page) {}

  bar() {
    return this.page.getByRole("search", { name: "Find" });
  }

  field() {
    return this.bar().getByRole("textbox", { name: "Find" });
  }

  button(name: string) {
    return this.bar().getByRole("button", { name });
  }

  count() {
    return this.bar().getByRole("status");
  }

  /** What is next to the scroll bar, from top to bottom. */
  marks() {
    return this.page.locator(".preview-search-marks > span");
  }

  /** The text of all matches, or of the current one. */
  async highlighted(name: "preview-match" | "preview-current-match" = "preview-match") {
    return this.page.evaluate((name) => [...(CSS.highlights.get(name) ?? [])].map(String), name);
  }

  /** How far the current match is from the top of the preview, as a part of its height. */
  async currentPlace() {
    return this.page.evaluate(() => {
      const [range] = [...(CSS.highlights.get("preview-current-match") ?? [])] as Range[];
      const view = document.querySelector(".markdown-preview")?.getBoundingClientRect();
      if (!range || !view) return;
      return (range.getBoundingClientRect().top - view.top) / view.height;
    });
  }
}

/** Opens a file from the worktree as a preview. */
async function openPreview(page: Page, workbench: Workbench, name = "notes.md") {
  await workbench.open();
  await page.locator(".worktree-label").getByText(name, { exact: true }).click();
  await workbench.textBar(MAIN).previewButton.click();
  const shown = workbench.view(MAIN).getByRole("document", { name, exact: true });
  await expect(shown).toBeVisible();
  return { shown, search: new PreviewSearch(page) };
}

test("the keys of the browser search a preview in its tab", async ({ page, repository, workbench }) => {
  const text = `# A needle\n\n${FILLER}\nOne needle, two Needles\n\n${FILLER}\nThe last needle\n\n${FILLER}`;
  writeFileSync(join(repository, "notes.md"), text);
  const { shown, search } = await openPreview(page, workbench);
  const readTop = () => shown.evaluate(({ scrollTop }) => scrollTop);

  // The button for the preview still has the focus.
  await page.keyboard.press("Control+f");
  await expect(search.field()).toBeFocused();
  await expect(search.count()).toHaveText("");
  await expect(search.button("Next match")).toBeDisabled();
  await page.keyboard.type("needle");
  await expect(search.count()).toHaveText("1 of 4");
  expect(await search.highlighted()).toEqual(["needle", "needle", "Needle", "needle"]);
  // Two are in the same line.
  await expect(search.marks()).toHaveCount(3);
  expect(await readTop()).toBe(0);
  // The bar does not cover the first line.
  const [bar, heading] = [await search.bar().boundingBox(), await shown.getByRole("heading").boundingBox()];
  expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeLessThanOrEqual(heading?.y ?? 0);

  await page.keyboard.press("Enter");
  await expect(search.count()).toHaveText("2 of 4");
  await expect.poll(() => search.currentPlace()).toBeCloseTo(0.5, 1);
  const top = await readTop();
  await page.keyboard.press("F3");
  await expect(search.count()).toHaveText("3 of 4");
  expect(await search.highlighted("preview-current-match")).toEqual(["Needle"]);
  // It was in view already.
  expect(await readTop()).toBe(top);
  await search.button("Next match").click();
  await search.button("Next match").click();
  await expect(search.count()).toHaveText("1 of 4");
  await search.field().press("Shift+Enter");
  await expect(search.count()).toHaveText("4 of 4");
  await expect.poll(() => search.currentPlace()).toBeCloseTo(0.5, 1);

  await page.keyboard.press("Escape");
  await expect(search.bar()).toHaveCount(0);
  await expect(search.marks()).toHaveCount(0);
  await expect(shown).toBeFocused();
  expect(await search.highlighted()).toEqual([]);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("needle");

  // It goes on from there, with what was searched.
  await page.keyboard.press("Control+f");
  await expect(search.field()).toHaveValue("needle");
  await expect(search.count()).toHaveText("4 of 4");
  await page.keyboard.type("nothing");
  await expect(search.count()).toHaveText("No results");
  await search.button("Close").click();
  await expect(search.bar()).toHaveCount(0);

  await shown.getByText("Line 7", { exact: true }).last().selectText();
  await page.keyboard.press("Control+f");
  await expect(search.field()).toHaveValue("Line 7");
  await expect(search.count()).toHaveText("3 of 3");
});

test("a search in a preview has the options of the editor, and finds text as it shows", async ({
  page,
  repository,
  workbench,
}) => {
  const text = [
    "Some **bo**ld text over",
    "two   lines",
    "",
    "Bold bolder",
    "",
    "| a | b |",
    "| - | - |",
    "| left | right |",
    "",
    "```ts",
    "const  bold = 1;",
    "```",
  ].join("\n");
  writeFileSync(join(repository, "notes.md"), text);
  const { shown, search } = await openPreview(page, workbench);
  await expect(shown.locator("pre span").first()).toBeVisible();
  await page.keyboard.press("Control+f");
  const find = async (pattern: string, ...found: string[]) => {
    await search.field().fill(pattern);
    await expect(search.count()).toHaveText(found.length > 0 ? `1 of ${found.length}` : "No results");
    expect(await search.highlighted()).toEqual(found);
  };

  await find("bold", "bold", "Bold", "bold", "bold");
  await search.button("Match case").click();
  await find("bold", "bold", "bold", "bold");
  await expect(search.field()).toBeFocused();
  await page.keyboard.press("Alt+w");
  await expect(search.button("Match whole word")).toHaveAttribute("aria-pressed", "true");
  await find("bold", "bold", "bold");
  await page.keyboard.press("Alt+w");

  await find("over two lines", "over\ntwo   lines");
  await find("const  bold", "const  bold");
  await find("leftright");
  await find("lines Bold");
  await find("b.ld");
  await search.button("Regular expression").click();
  await find("b.ld", "bold", "bold", "bold");
  await find("^\\w+$", "a", "b", "left", "right");
  await expect(search.field()).not.toHaveAttribute("aria-invalid", "true");
  await find("(");
  await expect(search.field()).toHaveAttribute("aria-invalid", "true");
});

test("a search in a preview goes along with the text, and unfolds what it finds", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  const text = `needle\n\n${FILLER}\n<details><summary>More</summary>\n\nfolded needle\n\n</details>\n`;
  writeFileSync(join(repository, "notes.md"), text);
  const { shown, search } = await openPreview(page, workbench);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("needle");
  await expect(search.count()).toHaveText("1 of 2");
  await expect(shown.getByText("folded needle")).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(shown.getByText("folded needle")).toBeInViewport();

  await shown.evaluate((element) => element.scrollTo({ top: 300 }));
  const other = new Workbench(await context.newPage());
  await other.open();
  await other.viewInput(MAIN, "notes.md").focus();
  await other.viewInput(MAIN, "notes.md").press("Control+Home");
  await other.viewInput(MAIN, "notes.md").pressSequentially("needle needle ");
  await expect(search.count()).toHaveText(/of 4$/);
  expect(await search.highlighted()).toEqual(["needle", "needle", "needle", "needle"]);
  // The user has scrolled away from the match.
  expect(await shown.evaluate(({ scrollTop }) => scrollTop)).toBe(300);
});

test("a preview takes the keys from the worktree, but not from a terminal", async ({
  page,
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "notes.md"), "needle");
  writeFileSync(join(repository, "app.ts"), "const needle = 1;");
  const { search } = await openPreview(page, workbench);
  const openFile = (name: string) => page.locator(".worktree-label").getByText(name, { exact: true }).click();
  await openFile("app.ts");
  await expect(workbench.viewInput(MAIN, "app.ts")).toBeAttached();
  await page.keyboard.press("Control+f");
  await openFile("notes.md");
  await expect(search.bar()).toHaveCount(0);
  await page.keyboard.press("Control+f");
  await expect(search.field()).toBeFocused();
  await page.keyboard.press("Escape");

  await workbench.viewInput("Bottom panel", SHELL).focus();
  await page.keyboard.press("Control+f");
  await expect(workbench.viewInput("Bottom panel", SHELL)).toBeFocused();
  await expect(search.bar()).toHaveCount(0);
});
