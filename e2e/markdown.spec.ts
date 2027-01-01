import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";

function openFile(page: Page, name: string) {
  return page.locator(".worktree-label").getByText(name, { exact: true }).click();
}

function preview(workbench: Workbench, title: string) {
  return workbench.view(MAIN).getByRole("document", { name: title, exact: true });
}

/** How far something is below the top of a preview, in pixels. */
async function distanceFromTop(shown: Locator, target: Locator) {
  const [view, box] = [await shown.boundingBox(), await target.boundingBox()];
  return Math.round((box?.y ?? 0) - (view?.y ?? 0));
}

/** Text that is higher than the view. */
const FILLER = Array.from({ length: 60 }, (_, index) => `Line ${index + 1}\n`).join("\n");

test("a Markdown file switches between its text and a preview", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  const text = "# Title\n\nSome **bold** text\n\n- [x] done\n\n| a | b |\n| - | - |\n| 1 | 2 |\n";
  writeFileSync(join(repository, "notes.md"), text);
  writeFileSync(join(repository, "app.ts"), "const a = 1;");
  await workbench.open();
  const { previewButton, typeButton, pickType } = workbench.textBar(MAIN);
  await openFile(page, "app.ts");
  await expect(typeButton).toHaveText("TypeScript");
  await expect(previewButton).toHaveCount(0);

  await openFile(page, "notes.md");
  const input = workbench.viewInput(MAIN, "notes.md");
  const shown = preview(workbench, "notes.md");
  await expect(input).toBeAttached();
  await expect(previewButton).toHaveAttribute("aria-pressed", "false");
  const [previewBox, typeBox] = [await previewButton.boundingBox(), await typeButton.boundingBox()];
  expect((previewBox?.x ?? 0) + (previewBox?.width ?? 0)).toBeLessThanOrEqual(typeBox?.x ?? 0);
  await previewButton.click();
  await expect(previewButton).toHaveAttribute("aria-pressed", "true");
  await expect(input).toHaveCount(0);
  await expect(shown.getByRole("heading", { name: "Title" })).toBeVisible();
  await expect(shown.locator("strong")).toHaveText("bold");
  await expect(shown.getByRole("checkbox")).toBeChecked();
  await expect(shown.getByRole("cell")).toHaveText(["1", "2"]);

  // The other window has the text, and what is typed there shows here.
  const other = new Workbench(await context.newPage());
  await other.open();
  await other.viewInput(MAIN, "notes.md").focus();
  await other.viewInput(MAIN, "notes.md").press("Control+Home");
  await other.viewInput(MAIN, "notes.md").pressSequentially("# First\n\n");
  await expect(shown.getByRole("heading")).toHaveText(["First", "Title"]);

  // It stays while the tab shows another file, and with another name.
  await openFile(page, "app.ts");
  await expect(previewButton).toHaveCount(0);
  await openFile(page, "notes.md");
  await expect(shown).toBeVisible();
  await workbench.renameTab(MAIN, 1, "others.md");
  await expect(preview(workbench, "others.md")).toBeVisible();

  await previewButton.click();
  await expect(preview(workbench, "others.md")).toHaveCount(0);
  await expect(workbench.view(MAIN).locator(".view-lines")).toContainText("# First");
  await previewButton.click();
  await pickType("Plain Text");
  await expect(previewButton).toHaveCount(0);
  await expect(workbench.viewInput(MAIN, "others.md")).toBeAttached();
});

test("a preview stays after a reload and after its tab is closed, and is scrolled to where it was", async ({
  page,
  repository,
  workbench,
}) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="2000"/>';
  const lines = Array.from({ length: 100 }, (_, index) => `Line ${index + 1}\n`);
  writeFileSync(join(repository, "tall.svg"), svg);
  // It is only this long once it has the images.
  writeFileSync(join(repository, "notes.md"), `![one](tall.svg)\n\n${lines.join("\n")}\n![two](tall.svg)\n`);
  writeFileSync(join(repository, "app.ts"), "const a = 1;");
  await workbench.open();
  await openFile(page, "notes.md");
  const { previewButton } = workbench.textBar(MAIN);
  const input = workbench.viewInput(MAIN, "notes.md");
  const editorText = workbench.viewContent(MAIN, "notes.md").locator(".view-lines");
  await input.focus();
  await input.press("Control+End");
  await expect(editorText).toContainText("Line 100");

  await previewButton.click();
  const shown = preview(workbench, "notes.md");
  const readTop = () => shown.evaluate(({ scrollTop }) => scrollTop);
  const scrollFromEnd = async (distance: number) => {
    await expect.poll(() => shown.evaluate(({ scrollHeight }) => scrollHeight)).toBeGreaterThan(6000);
    return shown.evaluate(async (element, distance) => {
      // The page only knows of it with the next frame.
      const scrolled = new Promise((resolve) => element.addEventListener("scroll", resolve, { once: true }));
      element.scrollTop = element.scrollHeight - element.clientHeight - distance;
      await scrolled;
      return element.scrollTop;
    }, distance);
  };
  const top = await scrollFromEnd(100);
  await page.reload();
  await expect(previewButton).toHaveAttribute("aria-pressed", "true");
  await expect.poll(readTop).toBe(top);
  // Nobody scrolled since then.
  await page.reload();
  await expect.poll(readTop).toBe(top);

  await openFile(page, "app.ts");
  await expect(shown).toHaveCount(0);
  await openFile(page, "notes.md");
  await expect.poll(readTop).toBe(top);
  await (await workbench.openTabMenu(MAIN, 0)).close.click();
  await expect(workbench.tabs(MAIN)).toHaveText(["app.ts"]);
  await openFile(page, "notes.md");
  await expect(previewButton).toHaveAttribute("aria-pressed", "true");
  await expect.poll(readTop).toBe(top);
  const nextTop = await scrollFromEnd(2500);
  expect(nextTop).toBeLessThan(top);

  // The editor has a place of its own.
  await previewButton.click();
  await expect(editorText).toContainText("Line 100");
  await page.reload();
  await expect(previewButton).toHaveAttribute("aria-pressed", "false");
  await expect(editorText).toContainText("Line 100");
  await previewButton.click();
  await expect.poll(readTop).toBe(nextTop);
});

test("a preview does not run or restyle anything, and links leave the app alone", async ({
  page,
  repository,
  workbench,
}) => {
  const text = [
    '<img src="data:," onerror="window.isUnsafe = true" alt="broken">',
    "<script>window.isUnsafe = true</script>",
    "<style>body { display: none }</style>",
    '<p id="root" class="workbench-loading" style="position: fixed">raw</p>',
    "",
    "[web](https://example.com) [script](javascript:window.isUnsafe=true) [outside](../other.md)",
    "",
    "![picture](picture.png)",
  ].join("\n");
  writeFileSync(join(repository, "unsafe.md"), text);
  await workbench.open();
  await openFile(page, "unsafe.md");
  await workbench.textBar(MAIN).previewButton.click();
  const shown = preview(workbench, "unsafe.md");
  await expect(shown.getByText("raw")).toBeVisible();
  await expect(shown.locator("script, style, [onerror], [style], [class], [id]")).toHaveCount(0);
  await expect(shown.locator("a[href]")).toHaveCount(1);
  await expect(shown.getByRole("link", { name: "web" })).toHaveAttribute("target", "_blank");
  await expect(shown.getByText("outside", { exact: true })).toBeVisible();
  await expect(shown.getByAltText("picture")).not.toHaveAttribute("src");
  expect(await page.evaluate(() => "isUnsafe" in window)).toBe(false);
});

test("a preview opens linked files in tabs, and has the images and the colors of code", async ({
  page,
  repository,
  workbench,
}) => {
  const svg = (width: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"/>`;
  mkdirSync(join(repository, "docs"));
  writeFileSync(join(repository, "app.ts"), "const a = 1;");
  writeFileSync(join(repository, "docs/a b.svg"), svg(30));
  writeFileSync(join(repository, "wide.svg"), svg(50));
  const text = [
    "[code](../app.ts#L1) [other](other.md)",
    "",
    "![near](<a b.svg>) ![far](/wide.svg) ![missing](missing.png)",
    "",
    '<picture><source srcset="../wide.svg 1x, nope.svg 2x"><img src="a b.svg" alt="picked"></picture>',
    "",
    "```ts",
    'const a = "<b>";',
    "",
    "// end",
    "```",
    "",
    "```",
    "const plain = 1;",
    "```",
  ].join("\n");
  writeFileSync(join(repository, "docs/notes.md"), text);
  writeFileSync(join(repository, "docs/other.md"), "# Other");
  await workbench.open();
  await openFile(page, "docs");
  await openFile(page, "notes.md");
  await workbench.textBar(MAIN).previewButton.click();
  const shown = preview(workbench, "notes.md");

  const widthOf = (alt: string) =>
    shown.getByAltText(alt).evaluate((image: HTMLImageElement) => image.naturalWidth);
  await expect(shown.getByAltText("near")).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);
  await expect.poll(() => widthOf("near")).toBe(30);
  await expect.poll(() => widthOf("far")).toBe(50);
  await expect.poll(() => widthOf("picked")).toBe(50);
  await expect(shown.getByAltText("missing")).not.toHaveAttribute("src");

  const [code, plain] = [shown.locator("pre").first(), shown.locator("pre").last()];
  const keyword = code.locator("span", { hasText: /^const$/ });
  await expect(keyword).toHaveCSS("color", "rgb(0, 0, 255)");
  await expect(code).toHaveText('const a = "<b>";\n\n// end\n', { useInnerText: false });
  await expect(plain.locator("span")).toHaveCount(0);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(keyword).toHaveCSS("color", "rgb(86, 156, 214)");

  await shown.getByRole("link", { name: "code" }).click();
  await expect(workbench.tabs(MAIN)).toHaveText(["notes.md", "app.ts"]);
  await expect(workbench.viewInput(MAIN, "app.ts")).toBeFocused();
  await workbench.tabs(MAIN).first().click();
  await shown.getByRole("link", { name: "other" }).click({ button: "middle" });
  await expect(workbench.tabs(MAIN)).toHaveText(["notes.md", "app.ts", "other.md"]);
  expect(page.context().pages()).toHaveLength(1);
});

test("a link to a part of the same text scrolls to it", async ({ page, repository, workbench }) => {
  const links = [
    "[second](#usage-1)",
    "[own](notes.md#Whats-New)",
    "[id](#links)",
    "[name](#by%20name)",
    "[folded](#folded)",
    "[missing](#missing)",
  ];
  const text = [
    links.join(" "),
    ...[
      "## Usage",
      "## Usage",
      "## What's `New`?",
      '<p id="links">by id</p>',
      '<a name="by name"></a>by name',
    ],
    "<details><summary>More</summary>\n\n## Folded\n\n</details>",
    "[start](#top)",
  ];
  writeFileSync(join(repository, "notes.md"), text.join(`\n\n${FILLER}\n\n`));
  await workbench.open();
  await openFile(page, "notes.md");
  await workbench.textBar(MAIN).previewButton.click();
  const shown = preview(workbench, "notes.md");
  const readTop = () => shown.evaluate(({ scrollTop }) => scrollTop);
  const follow = (name: string) => shown.getByRole("link", { name, exact: true }).click();

  const usage = shown.getByRole("heading", { name: "Usage" }).last();
  await follow("second");
  await expect.poll(() => distanceFromTop(shown, usage)).toBe(16);
  const top = await readTop();
  await page.reload();
  await expect.poll(readTop).toBe(top);
  await follow("start");
  await expect.poll(readTop).toBe(0);
  // It is the same link as before.
  await follow("second");
  await expect.poll(readTop).toBe(top);

  for (const [link, target] of [
    ["own", shown.getByRole("heading", { name: "What's New?" })],
    ["id", shown.getByText("by id")],
    ["name", shown.getByText("by name")],
    ["folded", shown.getByRole("heading", { name: "Folded" })],
  ] as const) {
    await follow(link);
    await expect.poll(() => distanceFromTop(shown, target)).toBeLessThan(40);
    await expect(target).toBeInViewport();
  }
  await follow("start");
  await expect.poll(readTop).toBe(0);
  await follow("missing");
  expect(await readTop()).toBe(0);
  await expect(workbench.tabs(MAIN)).toHaveText(["notes.md"]);
  await expect(shown.locator("[id], [name]")).toHaveCount(0);
});

test("a link to a part of another file shows that in its tab, as a preview too", async ({
  page,
  repository,
  workbench,
}) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="2000"/>';
  const code = Array.from({ length: 200 }, (_, index) => `const line${index + 1} = 1;`);
  writeFileSync(join(repository, "tall.svg"), svg);
  writeFileSync(join(repository, "app.ts"), code.join("\n"));
  writeFileSync(
    join(repository, "notes.md"),
    "[part](other.md#part) [all](other.md) [lines](app.ts#L150-L151)",
  );
  // The part is further down once the image is there.
  writeFileSync(join(repository, "other.md"), `![tall](tall.svg)\n\n${FILLER}\n## Part\n\n${FILLER}`);
  await workbench.open();
  await openFile(page, "notes.md");
  const { previewButton } = workbench.textBar(MAIN);
  await previewButton.click();
  const [notes, other] = [preview(workbench, "notes.md"), preview(workbench, "other.md")];
  const part = other.getByRole("heading", { name: "Part" });

  await notes.getByRole("link", { name: "part" }).click();
  await expect(workbench.tabs(MAIN)).toHaveText(["notes.md", "other.md"]);
  await expect(previewButton).toHaveAttribute("aria-pressed", "true");
  await expect(other).toBeFocused();
  await expect.poll(() => other.evaluate(({ scrollTop }) => scrollTop)).toBeGreaterThan(2000);
  await expect.poll(() => distanceFromTop(other, part)).toBe(16);

  // The tab is there already, and shows the text.
  await previewButton.click();
  await expect(workbench.viewInput(MAIN, "other.md")).toBeAttached();
  await workbench.tabs(MAIN).first().click();
  await notes.getByRole("link", { name: "all" }).click();
  await expect(other).toBeFocused();
  await expect(workbench.tabs(MAIN)).toHaveText(["notes.md", "other.md"]);

  await workbench.tabs(MAIN).first().click();
  await notes.getByRole("link", { name: "lines" }).click();
  await expect(workbench.viewInput(MAIN, "app.ts")).toBeFocused();
  await expect(workbench.view(MAIN).locator(".view-lines")).toContainText("line150");
  await page.keyboard.press("Delete");
  await expect(workbench.view(MAIN).locator(".view-lines")).not.toContainText(/line15[01]/);
  await expect(workbench.view(MAIN).locator(".view-lines")).toContainText("line152");
});
