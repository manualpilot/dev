import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import type { Locator, Page } from "@playwright/test";
import { expect, test, type Workbench } from "./fixtures.ts";

const MAIN = "Main section";

function openFile(page: Page, name: string) {
  return page.locator(".worktree-label").getByText(name, { exact: true }).click();
}

/** Makes a PNG with a single color. */
function createPng(width: number, height: number, color: readonly [number, number, number] = [255, 0, 0]) {
  const chunk = (type: string, data: Buffer) => {
    const content = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(content));
    return Buffer.concat([length, content, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const row = Buffer.concat([Buffer.alloc(1), Buffer.alloc(width * 3, Buffer.from(color))]);
  const rows = Buffer.concat(Array.from({ length: height }, () => row));
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** What the main section has for an image, by its name. */
function findImage(workbench: Workbench, title: string) {
  const { bar, previewButton, typeButton } = workbench.textBar(MAIN);
  const view = workbench.view(MAIN).getByRole("document", { name: title, exact: true });
  return {
    view,
    image: view.getByRole("img", { name: title, exact: true }),
    zoomInButton: bar.getByRole("button", { name: "Zoom in" }),
    zoomOutButton: bar.getByRole("button", { name: "Zoom out" }),
    scaleButton: bar.getByRole("button", { name: /^Zoom: / }),
    previewButton,
    typeButton,
  };
}

async function measure(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("it is not visible");
  return { ...box, centerX: box.x + box.width / 2, centerY: box.y + box.height / 2 };
}

function readScroll(view: Locator) {
  return view.evaluate(({ scrollLeft, scrollTop, scrollWidth, scrollHeight, clientWidth, clientHeight }) => ({
    left: scrollLeft,
    top: scrollTop,
    maxLeft: scrollWidth - clientWidth,
    maxTop: scrollHeight - clientHeight,
  }));
}

async function expectCentered(image: Locator, view: Locator) {
  const [inside, outside] = [await measure(image), await measure(view)];
  expect(Math.abs(inside.centerX - outside.centerX)).toBeLessThan(1);
  expect(Math.abs(inside.centerY - outside.centerY)).toBeLessThan(1);
}

test("an image shows in the middle, and all of it if it is large", async ({
  page,
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "small.png"), createPng(40, 20));
  writeFileSync(join(repository, "large.PNG"), createPng(3000, 1000));
  await workbench.open();
  await openFile(page, "small.png");
  const small = findImage(workbench, "small.png");
  await expect(small.scaleButton).toHaveText("100%");
  await workbench.tabs(MAIN).first().click();
  await expect(small.view).toBeFocused();
  await expect(small.typeButton).toHaveCount(0);
  await expect(small.previewButton).toHaveCount(0);
  await expect(workbench.textBar(MAIN).label).toHaveText("small.png");
  expect(await measure(small.image)).toMatchObject({ width: 40, height: 20 });
  await expectCentered(small.image, small.view);

  await openFile(page, "large.PNG");
  const large = findImage(workbench, "large.PNG");
  await expect(large.image).toBeVisible();
  await expect(large.scaleButton).not.toHaveText("100%");
  await expectCentered(large.image, large.view);
  const { width } = await measure(large.image);
  expect(width).toBeCloseTo((await measure(large.view)).width - 32, 0);
  expect(await readScroll(large.view)).toMatchObject({ maxLeft: 0, maxTop: 0 });

  // It goes along with the view.
  await workbench.drag("Left panel", 100);
  await expect.poll(async () => Math.round((await measure(large.image)).width)).toBe(Math.round(width - 100));
  await expectCentered(large.image, large.view);
});

test("the buttons zoom an image around the middle, and it scrolls in all directions", async ({
  page,
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "a.png"), createPng(1000, 1000));
  writeFileSync(join(repository, "b.png"), createPng(10, 10));
  await workbench.open();
  await openFile(page, "a.png");
  const { view, image, zoomInButton, zoomOutButton, scaleButton } = findImage(workbench, "a.png");
  await expect(image).toBeVisible();
  const fit = await scaleButton.innerText();
  expect(fit).not.toBe("100%");
  await scaleButton.click();
  await expect(scaleButton).toHaveText("100%");
  await zoomInButton.click();
  await zoomInButton.click();
  await expect(scaleButton).toHaveText("200%");
  expect(await measure(image)).toMatchObject({ width: 2000, height: 2000 });
  await expectCentered(image, view);

  const { left, top, maxLeft, maxTop } = await readScroll(view);
  expect([left, top]).toEqual([expect.closeTo(maxLeft / 2, -1), expect.closeTo(maxTop / 2, -1)]);
  await view.hover();
  await page.mouse.wheel(-5000, -5000);
  await expect.poll(async () => (await readScroll(view)).left).toBe(0);
  await expect.poll(async () => (await readScroll(view)).top).toBe(0);
  const [corner, start] = [await measure(image), await measure(view)];
  expect([corner.x, corner.y]).toEqual([start.x, start.y]);
  await page.mouse.wheel(5000, 0);
  await expect.poll(async () => (await readScroll(view)).left).toBe(maxLeft);
  expect((await readScroll(view)).top).toBe(0);
  await expect(scaleButton).toHaveText("200%");
  await view.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await readScroll(view)).left).toBeLessThan(maxLeft);

  // The scale is still there when the tab shows again.
  await openFile(page, "b.png");
  await expect(findImage(workbench, "b.png").scaleButton).toHaveText("100%");
  await openFile(page, "a.png");
  await expect(scaleButton).toHaveText("200%");
  await zoomOutButton.click();
  await expect(scaleButton).toHaveText("150%");
  await scaleButton.click();
  await expect(scaleButton).toHaveText(fit);
  await expectCentered(image, view);
});

test("an image that is larger than the view scrolls when it is dragged", async ({
  page,
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "a.png"), createPng(1500, 1500));
  await workbench.open();
  await openFile(page, "a.png");
  const { view, image, scaleButton } = findImage(workbench, "a.png");
  await expect(image).toBeVisible();
  const { centerX: x, centerY: y } = await measure(view);

  // There is nothing to scroll while it fits.
  await expect(image).toHaveCSS("cursor", "auto");
  const before = await measure(image);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y + 50, { steps: 5 });
  await expect(image).toHaveCSS("cursor", "auto");
  await page.mouse.up();
  expect(await measure(image)).toEqual(before);

  await scaleButton.click();
  await expect(scaleButton).toHaveText("100%");
  await expect(image).toHaveCSS("cursor", "grab");
  const { left, top, maxLeft } = await readScroll(view);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(image).toHaveCSS("cursor", "grabbing");
  await page.mouse.move(x - 120, y + 70, { steps: 5 });
  await expect.poll(() => readScroll(view)).toMatchObject({ left: left + 120, top: top - 70 });
  // It goes on outside of the view, but not past the end of the image.
  await page.mouse.move(5, 700, { steps: 5 });
  await page.mouse.move(1270, 700, { steps: 5 });
  await page.mouse.move(5, 5, { steps: 5 });
  const end = { left: maxLeft, top: top + y - 5 };
  await expect.poll(() => readScroll(view)).toMatchObject(end);
  await page.mouse.up();
  await expect(image).toHaveCSS("cursor", "grab");
  await expect(view).toBeFocused();

  // Only the left button drags, and only while it is down.
  await page.mouse.move(x, y);
  await page.mouse.move(x + 60, y + 60, { steps: 5 });
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  expect(await readScroll(view)).toMatchObject(end);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
});

test("the wheel with Ctrl zooms an image around the mouse, and not the page", async ({
  page,
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "a.png"), createPng(800, 800));
  await workbench.open();
  await openFile(page, "a.png");
  const { view, image, zoomInButton, scaleButton } = findImage(workbench, "a.png");
  await expect(image).toBeVisible();
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  // Until it is larger than the view, it stays in the middle.
  await scaleButton.click();
  await zoomInButton.click();
  await expect(scaleButton).toHaveText("150%");
  const [before, { x, y }] = [await measure(image), await measure(view)];
  const mouse = { x: x + 100, y: y + 50 };
  const findPlace = (box: typeof before) => [(mouse.x - box.x) / box.width, (mouse.y - box.y) / box.height];
  const place = findPlace(before).map((part) => expect.closeTo(part, 2));
  await page.mouse.move(mouse.x, mouse.y);
  await page.keyboard.down("Control");
  for (let turn = 0; turn < 8; turn++) await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await measure(image)).width).toBeGreaterThan(before.width * 6);
  expect(findPlace(await measure(image))).toEqual(place);
  for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await measure(image)).width).toBeLessThan(before.width * 3);
  expect(findPlace(await measure(image))).toEqual(place);
  for (let turn = 0; turn < 30; turn++) await page.mouse.wheel(0, 100);
  await page.keyboard.up("Control");
  await expect(scaleButton).toHaveText("5%");
  await expectCentered(image, view);
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(ratio);
});

test("an image is the one in its file, also after that changes, moves or breaks", async ({
  page,
  repository,
  workbench,
}) => {
  const file = join(repository, "a.png");
  const alert = page.getByRole("main").getByRole("alert");
  writeFileSync(file, createPng(40, 20));
  await workbench.open();
  await openFile(page, "a.png");
  const { image, zoomInButton, scaleButton } = findImage(workbench, "a.png");
  await expect(image).toHaveCSS("width", "40px");
  await zoomInButton.click();
  await expect(image).toHaveCSS("width", "60px");
  writeFileSync(file, createPng(60, 20, [0, 0, 255]));
  await expect(image).toHaveCSS("width", "90px");
  await expect(scaleButton).toHaveText("150%");

  writeFileSync(file, new Uint8Array([0, 1, 2]));
  await expect(alert).toHaveText("The browser cannot show this image");
  writeFileSync(file, createPng(20, 20));
  await expect(image).toHaveCSS("width", "30px");
  mkdirSync(join(repository, "other"));
  renameSync(file, join(repository, "other/a.png"));
  await expect(alert).toHaveText("The server could not read this image");
  renameSync(join(repository, "other/a.png"), file);
  await expect(image).toHaveCSS("width", "30px");
  await expect(alert).toHaveCount(0);
});

test("an SVG shows as an image at first, and has its text", async ({
  context,
  page,
  repository,
  workbench,
}) => {
  const start = '<svg xmlns="http://www.w3.org/2000/svg" width="';
  writeFileSync(join(repository, "icon.svg"), `${start}40" height="20"><text>é</text></svg>`);
  await workbench.open();
  await openFile(page, "icon.svg");
  const { view, image, zoomInButton, scaleButton, previewButton, typeButton } = findImage(
    workbench,
    "icon.svg",
  );
  await expect(image).toHaveCSS("width", "40px");
  await workbench.tabs(MAIN).first().click();
  await expect(view).toBeFocused();
  await expectCentered(image, view);
  await expect(typeButton).toHaveText("XML");
  await expect(previewButton).toHaveAttribute("aria-pressed", "true");
  await zoomInButton.click();
  await expect(image).toHaveCSS("width", "60px");

  // What someone types in another window shows here, also before it is saved.
  const otherPage = await context.newPage();
  const other = new (workbench.constructor as new (page: Page) => Workbench)(otherPage);
  await other.open();
  await other.textBar(MAIN).previewButton.click();
  const input = other.viewInput(MAIN, "icon.svg");
  await expect(input).toBeAttached();
  await expect(findImage(other, "icon.svg").scaleButton).toHaveCount(0);
  await input.focus();
  await otherPage.keyboard.press("Control+Home");
  for (const _ of start) await otherPage.keyboard.press("ArrowRight");
  await otherPage.keyboard.type("1");
  await expect(image).toHaveCSS("width", "210px");
  await expect(scaleButton).toHaveText("150%");
  await otherPage.keyboard.press("Control+Home");
  await otherPage.keyboard.press("Delete");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("The browser cannot show this image");

  await previewButton.click();
  await expect(workbench.viewInput(MAIN, "icon.svg")).toBeAttached();
  await expect(workbench.viewContent(MAIN, "icon.svg").locator(".view-lines")).toHaveText(/^svg/);
});

test("a reload keeps how an SVG shows", async ({ page, repository, workbench }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1500"/>';
  writeFileSync(join(repository, "a.svg"), svg);
  writeFileSync(join(repository, "b.svg"), svg);
  await workbench.open();
  await openFile(page, "a.svg");
  const { view, image, scaleButton, previewButton } = findImage(workbench, "a.svg");
  await expect(image).toBeVisible();
  await scaleButton.click();
  await expect(scaleButton).toHaveText("100%");
  await view.evaluate(async (element) => {
    // The page only knows of it with the next frame.
    const scrolled = new Promise((resolve) => element.addEventListener("scroll", resolve, { once: true }));
    element.scrollTo({ left: 70, top: 130, behavior: "instant" });
    await scrolled;
  });
  await page.reload();
  await expect(scaleButton).toHaveText("100%");
  await expect.poll(() => readScroll(view)).toMatchObject({ left: 70, top: 130 });

  await openFile(page, "b.svg");
  await expect(findImage(workbench, "b.svg").image).toBeVisible();
  await expect(scaleButton).not.toHaveText("100%");
  await openFile(page, "a.svg");
  await expect.poll(() => readScroll(view)).toMatchObject({ left: 70, top: 130 });

  await previewButton.click();
  await expect(workbench.viewInput(MAIN, "a.svg")).toBeAttached();
  await page.reload();
  await expect(workbench.viewInput(MAIN, "a.svg")).toBeAttached();
  await expect(previewButton).toHaveAttribute("aria-pressed", "false");
});
