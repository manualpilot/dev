import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";

function openFile(page: Page, name: string) {
  return page.locator(".worktree-label").getByText(name, { exact: true }).click();
}

function preview(workbench: Workbench, title: string) {
  return workbench.view(MAIN).getByRole("document", { name: title, exact: true });
}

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
    "[web](https://example.com) [script](javascript:window.isUnsafe=true) [file](other.md)",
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
  await expect(shown.getByText("file", { exact: true })).toBeVisible();
  await expect(shown.getByAltText("picture")).not.toHaveAttribute("src");
  expect(await page.evaluate(() => "isUnsafe" in window)).toBe(false);
});
