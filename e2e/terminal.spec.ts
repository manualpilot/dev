import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { Page, WebSocketRoute } from "@playwright/test";
import { expect, SHELL, test, Workbench } from "./fixtures.ts";

const AREA = "Bottom panel";

test.beforeEach(async ({ context, workbench }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await workbench.open();
});

/** Opens a new tab with a terminal, which has a number and the focus then, and waits for its prompt. */
async function openTerminal(page: Page, workbench: Workbench, number = 1) {
  await workbench.addTab(AREA, number);
  await expect.poll(() => readScreen(page)).toBe("$");
}

async function run(page: Page, command: string) {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
}

/** What the terminal that shows is drawn on, once the server has given it a size. */
function findScreen(page: Page) {
  // Restty has other styles there from the start.
  return page.locator('.terminal-screen[style*="height:"] canvas').filter({ visible: true });
}

/**
 * Selects and copies all text in the terminal that shows, which leaves the focus there. It is "" if there is none. With
 * Shift, this also works while a program has the mouse.
 */
async function readScreen(page: Page, { withShift = false } = {}) {
  const box = await findScreen(page).boundingBox();
  if (!box) throw new Error("the terminal is not visible");
  await page.evaluate(() => navigator.clipboard.writeText(""));
  if (withShift) await page.keyboard.down("Shift");
  await page.mouse.move(box.x + 1, box.y + 1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height - 1, { steps: 3 });
  await page.mouse.up();
  if (withShift) await page.keyboard.up("Shift");
  await page.keyboard.press("Control+c");
  const copied = await page.evaluate(async () => {
    const end = performance.now() + 300;
    let text = "";
    while (!text && performance.now() < end) text = await navigator.clipboard.readText();
    return text;
  });
  // A click takes the selection away, so that the next Ctrl+C is for the shell again.
  if (withShift) await page.keyboard.down("Shift");
  await page.mouse.click(box.x + 1, box.y + 1);
  if (withShift) await page.keyboard.up("Shift");
  return copied.trimEnd();
}

/** Moves the mouse over the start of the terminal that shows, with the button down. */
async function drag(page: Page) {
  const box = await findScreen(page).boundingBox();
  if (!box) throw new Error("the terminal is not visible");
  await page.mouse.move(box.x + 1, box.y + 1);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 1, { steps: 3 });
  await page.mouse.up();
}

/** Opens the workspace in another window, which can have another size. */
async function openOther(page: Page, { width = 1280, height = 720 } = {}) {
  const other = await page.context().newPage();
  await other.setViewportSize({ width, height });
  const workbench = new Workbench(other);
  await workbench.open();
  await expect(findScreen(other)).toBeVisible();
  return { page: other, workbench };
}

test("a new terminal has the shell of the user in the worktree, and is still the same after a reload", async ({
  page,
  workbench,
  repository,
}) => {
  await openTerminal(page, workbench);
  await run(page, "pwd > where; name=value; echo do''ne");
  await expect.poll(() => readScreen(page)).toBe("$ pwd > where; name=value; echo do''ne\ndone\n$");
  expect(readFileSync(join(repository, "where"), "utf8")).toBe(`${repository}\n`);

  await page.reload();
  await expect.poll(() => readScreen(page)).toBe("$ pwd > where; name=value; echo do''ne\ndone\n$");
  await run(page, "clear; echo [$name]");
  await expect.poll(() => readScreen(page)).toBe("[value]\n$");
});

test("a terminal goes on while another tab shows, and when it moves to the main section", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  await run(page, "clear; name=one");
  await openTerminal(page, workbench, 2);
  await run(page, "clear; echo [$name]");
  await expect.poll(() => readScreen(page)).toBe("[]\n$");

  await workbench.bottomTab(1).click();
  await expect(workbench.viewContent(AREA, "Terminal 1")).toBeVisible();
  await workbench.addTab("Main section", 1);
  await workbench.dragTabOver(AREA, 0, 0);
  await page.mouse.up();
  await expect(workbench.viewInput("Main section", "Terminal 1")).toBeFocused();
  await page.keyboard.type("clear; echo [$name]\n");
  const { height = 0 } = (await workbench.view("Main section").locator("canvas").boundingBox()) ?? {};
  // There is more room here.
  expect(height).toBeGreaterThan(300);
  await workbench.closeButton(AREA).click();
  await expect.poll(() => readScreen(page)).toBe("[one]\n$");
});

test("the arrow keys move the cursor in the terminal right after a click on its tab", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  await run(page, "clear");
  await page.keyboard.type("echo ac");
  await openTerminal(page, workbench, 2);
  await workbench.bottomTab(1).click();
  await expect(workbench.viewInput(AREA, "Terminal 1")).toBeFocused();
  // The keys go nowhere before it is connected.
  await expect.poll(() => readScreen(page)).toBe("$ echo ac");
  await workbench.bottomTab(1).click();
  await page.keyboard.press("ArrowLeft");
  await run(page, "b");
  await expect.poll(() => readScreen(page)).toBe("$ echo abc\nabc\n$");
});

test("the arrow keys and the wheel scroll in a pager, and the wheel scrolls the terminal after it", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  const readFirstLine = async () => Number.parseInt(await readScreen(page), 10);
  await run(page, "clear; seq 1000; seq 1000 | LESS= less");
  await expect.poll(readFirstLine).toBe(1);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect.poll(readFirstLine).toBe(3);
  await page.keyboard.press("ArrowUp");
  await expect.poll(readFirstLine).toBe(2);
  await page.keyboard.press("End");
  await expect.poll(readFirstLine).toBeGreaterThan(900);
  await page.keyboard.press("Home");
  await expect.poll(readFirstLine).toBe(1);

  await findScreen(page).hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(readFirstLine).toBeGreaterThan(2);
  await page.mouse.wheel(0, -400);
  await expect.poll(readFirstLine).toBe(1);

  await page.keyboard.press("q");
  await expect.poll(() => readScreen(page)).toMatch(/\n1000\n\$$/);
  const before = await readFirstLine();
  await page.mouse.wheel(0, -200);
  await expect.poll(readFirstLine).toBeLessThan(before);
});

test("a program gets the arrow keys in the way that it asks for, until the terminal is reset", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  await run(page, "clear; printf '\\e[?1h'; cat -v");
  await expect.poll(() => readScreen(page)).toBe("");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Shift+ArrowUp");
  await expect.poll(() => readScreen(page)).toBe("^[OA^[[1;2A");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+d");

  await run(page, "printf '\\ec'; cat -v");
  await expect.poll(() => readScreen(page)).toBe("");
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => readScreen(page)).toBe("^[[A");
});

test("the tab closes when the shell ends, and the next terminal gets the focus", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  await openTerminal(page, workbench, 2);
  await page.keyboard.press("Control+d");
  await expect(workbench.tabs(AREA)).toHaveText(["Terminal 1"]);
  await expect(workbench.viewInput(AREA, "Terminal 1")).toBeFocused();
  await run(page, "exit");
  await expect(workbench.tabs(AREA)).toHaveCount(0);
  await expect(workbench.newTabButton(AREA)).toBeFocused();

  // It is a new one, not the one from before.
  await openTerminal(page, workbench);
});

test("a tab has the name of the program that runs, in all windows", async ({ page, workbench }) => {
  await workbench.focusFirstTerminal();
  const other = await openOther(page);
  await page.bringToFront();
  const [tabs, otherTabs] = [workbench.tabs(AREA), other.workbench.tabs(AREA)];
  await expect(otherTabs).toHaveText([SHELL]);
  await expect.poll(() => readScreen(page)).toBe("$");
  await run(page, "sleep 1000");
  await expect(tabs).toHaveText(["sleep"]);
  await expect(otherTabs).toHaveText(["sleep"]);
  await expect(workbench.viewInput(AREA, "sleep")).toBeFocused();

  await page.reload();
  await expect(tabs).toHaveText(["sleep"]);
  // The keys go nowhere before it is connected.
  await expect.poll(() => readScreen(page)).toContain("sleep 1000");
  await workbench.viewInput(AREA, "sleep").focus();
  await page.keyboard.press("Control+c");
  await expect(tabs).toHaveText([SHELL]);
  await expect(otherTabs).toHaveText([SHELL]);
  await other.page.close();
});

test("a tab keeps the name that it gets, until that is empty", async ({ page, workbench }) => {
  await workbench.focusFirstTerminal();
  const tabs = workbench.tabs(AREA);
  await workbench.renameTab(AREA, 0, "server");
  await expect(tabs).toHaveText(["server"]);
  await expect(workbench.viewInput(AREA, "server")).toBeFocused();
  await run(page, "sleep 1000");
  // Longer than it takes the server to see it.
  await page.waitForTimeout(2500);
  await expect(tabs).toHaveText(["server"]);
  await page.reload();
  await expect(tabs).toHaveText(["server"]);

  await workbench.renameTab(AREA, 0, "  ");
  await expect(tabs).toHaveText(["sleep"]);
  await expect(workbench.viewInput(AREA, "sleep")).toBeFocused();
  await page.keyboard.press("Control+c");
  await expect(tabs).toHaveText([SHELL]);
});

test("a tab does not keep the name of a program that ends while it is in the field", async ({
  page,
  workbench,
}) => {
  await workbench.focusFirstTerminal();
  const [tabs, input] = [workbench.tabs(AREA), workbench.tabNameInput(AREA)];
  await run(page, "sleep 4");
  await expect(tabs).toHaveText(["sleep"]);
  await tabs.nth(0).dblclick();
  await expect(input).toHaveValue("sleep");
  // The close button has the new name.
  await expect(workbench.panel(AREA).getByRole("button", { name: `Close ${SHELL}` })).toBeVisible();
  await expect(input).toHaveValue("sleep");
  await page.keyboard.press("Enter");
  await expect(tabs).toHaveText([SHELL]);
});

test("the shell ends when its tab closes", async ({ page, workbench, repository }) => {
  await openTerminal(page, workbench);
  const file = join(repository, "pid");
  await run(page, "echo $$ > pid");
  await expect.poll(() => existsSync(file) && readFileSync(file, "utf8")).toMatch(/\d\n/);
  const process = `/proc/${readFileSync(file, "utf8").trim()}`;
  expect(existsSync(process)).toBe(true);
  await workbench.closeTabButton(AREA, 1).click();
  await expect.poll(() => existsSync(process)).toBe(false);
});

test("a tab with a program that runs only closes after it is confirmed, which ends the program", async ({
  page,
  workbench,
  repository,
}) => {
  await openTerminal(page, workbench);
  const [tabs, modal] = [workbench.tabs(AREA), workbench.closeTabModal("Terminal 1")];
  await run(page, "echo $$ > pid; sleep 1000");
  const read = () => {
    const shell = readFileSync(join(repository, "pid"), "utf8").trim();
    return readFileSync(`/proc/${shell}/task/${shell}/children`, "utf8").trim();
  };
  await expect.poll(() => existsSync(join(repository, "pid")) && read()).toMatch(/^\d+$/);
  const process = `/proc/${read()}`;

  await workbench.closeTabButton(AREA, 1).click();
  await expect(modal).toContainText("sleep is running");
  await expect(modal.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(modal).toHaveCount(0);
  await expect(tabs).toHaveCount(1);
  expect(existsSync(process)).toBe(true);

  await tabs.nth(0).click({ button: "middle" });
  await modal.getByRole("button", { name: "Close tab" }).click();
  await expect(modal).toHaveCount(0);
  await expect(tabs).toHaveCount(0);
  await expect(workbench.newTabButton(AREA)).toBeFocused();
  await expect.poll(() => existsSync(process)).toBe(false);
});

test("closing all tabs asks about each one with a program that runs, until it is canceled", async ({
  page,
  workbench,
}) => {
  const tabs = workbench.tabs(AREA);
  for (const number of [1, 2, 3]) {
    await openTerminal(page, workbench, number);
    if (number === 2) continue;
    await run(page, "sleep 1000");
    await expect.poll(() => readScreen(page)).toContain("sleep 1000");
  }
  const closeAll = async () => (await workbench.openTabMenu(AREA, 0)).closeAll.click();
  const [first, third] = [workbench.closeTabModal("Terminal 1"), workbench.closeTabModal("Terminal 3")];

  await closeAll();
  await expect(first).toContainText("sleep is running");
  await expect(tabs).toHaveText(["Terminal 1", "Terminal 3"]);
  await first.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tabs).toHaveText(["Terminal 1", "Terminal 3"]);

  await closeAll();
  await first.getByRole("button", { name: "Close tab" }).click();
  await expect(third).toBeVisible();
  await expect(tabs).toHaveCount(1);
  await expect(third.getByRole("button", { name: "Cancel" })).toBeFocused();
  await third.getByRole("button", { name: "Close tab" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tabs).toHaveCount(0);
  await expect(workbench.newTabButton(AREA)).toBeFocused();
});

test("the question whether to close a terminal goes away when its shell ends", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  await run(page, "sleep 2; exit");
  await workbench.closeTabButton(AREA, 1).click();
  await expect(workbench.closeTabModal("Terminal 1")).toBeVisible();
  await expect(workbench.tabs(AREA)).toHaveCount(0);
  await expect(workbench.closeTabModal("Terminal 1")).toHaveCount(0);
});

test("two windows show the same terminal, at a height that both have room for", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  await run(page, "clear; stty size");
  await expect.poll(() => readScreen(page)).toMatch(/^\d+ \d+\n\$$/);
  const larger = await readScreen(page);

  // The panel has a size in pixels, but at most a part of the height of the window.
  const other = await openOther(page, { height: 250 });
  await other.workbench.viewInput(AREA, "Terminal 1").focus();
  await run(other.page, "clear; stty size");
  await expect.poll(() => readScreen(other.page)).toMatch(/^\d+ \d+\n\$$/);
  const smaller = await readScreen(other.page);
  expect(Number.parseInt(smaller, 10)).toBeLessThan(Number.parseInt(larger, 10));
  await page.bringToFront();
  await expect.poll(() => readScreen(page)).toBe(smaller);

  await other.page.close();
  await workbench.viewInput(AREA, "Terminal 1").focus();
  await run(page, "clear; stty size");
  await expect.poll(() => readScreen(page)).toBe(larger);
});

test("a narrow window does not change how the text flows, and scrolls to the cursor", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  const line = "x".repeat(80);
  await run(page, `clear; tput cols; echo ${line}`);
  await expect.poll(() => readScreen(page)).toMatch(/^\d+\nx{80}\n\$$/);
  const before = await readScreen(page);
  expect(Number.parseInt(before, 10)).toBeGreaterThan(line.length);

  const other = await openOther(page, { width: 700 });
  await other.workbench.viewInput(AREA, "Terminal 1").focus();
  const view = other.page.locator(".terminal-view-content");
  const scrolled = () => view.evaluate(({ scrollLeft }) => scrollLeft);
  expect(await scrolled()).toBe(0);
  await other.page.keyboard.type(`clear; tput cols; echo ${line}`);
  await expect.poll(scrolled).toBeGreaterThan(0);
  await other.page.keyboard.press("Enter");
  await expect.poll(scrolled).toBe(0);

  await view.hover();
  await other.page.mouse.wheel(100, 0);
  await expect.poll(scrolled).toBe(100);
  // It stays there until the cursor moves to another column.
  await other.page.waitForTimeout(500);
  expect(await scrolled()).toBe(100);
  await other.page.keyboard.type("x");
  await expect.poll(scrolled).toBe(0);
  await other.page.keyboard.press("Backspace");

  await page.bringToFront();
  await expect.poll(() => readScreen(page)).toBe(before);
  await other.page.close();
});

test("the terminal is back after the connection was lost", async ({ page, workbench }) => {
  let socket: WebSocketRoute | undefined;
  await page.routeWebSocket(/\/api\/terminals/, (route) => {
    socket = route;
    route.connectToServer();
  });
  await openTerminal(page, workbench);
  await run(page, "clear; name=value");
  await expect.poll(() => readScreen(page)).toBe("$");
  const before = socket;
  await socket?.close();
  await expect.poll(() => socket !== before).toBe(true);
  await expect(workbench.viewInput(AREA, "Terminal 1")).toBeFocused();
  await expect.poll(() => readScreen(page)).toBe("$");
  await run(page, "clear; echo [$name]");
  await expect.poll(() => readScreen(page)).toBe("[value]\n$");
});

test("text can be pasted, and programs can only write to the clipboard", async ({ page, workbench }) => {
  await openTerminal(page, workbench);
  await page.evaluate(() => navigator.clipboard.writeText("echo pas''ted"));
  await page.keyboard.press("Control+v");
  await page.keyboard.press("Enter");
  await expect.poll(() => readScreen(page)).toBe("$ echo pas''ted\npasted\n$");

  const read = () => page.evaluate(() => navigator.clipboard.readText());
  await run(page, "clear; printf '\\e]52;c;c2VjcmV0\\a'");
  await expect.poll(read).toBe("secret");
  // It is not written again with the rest.
  await page.evaluate(() => navigator.clipboard.writeText("later"));
  await page.reload();
  await expect(findScreen(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(await read()).toBe("later");

  await workbench.viewInput(AREA, "Terminal 1").focus();
  await run(page, "clear; printf '\\e]52;c;?\\a'; read -t 1 -s answer; echo [$answer]");
  await expect.poll(() => readScreen(page), { timeout: 10_000 }).toBe("[]\n$");
});

test("an image is pasted as the path of a file that has it", async ({ page, workbench, repository }) => {
  await openTerminal(page, workbench);
  const copyImage = () =>
    page.evaluate(async () => {
      const canvas = new OffscreenCanvas(3, 2);
      canvas.getContext("2d");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": await canvas.convertToBlob() })]);
    });
  await copyImage();
  await page.keyboard.type("cp ");
  await page.keyboard.press("Control+v");
  await expect.poll(() => readScreen(page)).toContain(".png");
  await run(page, " pasted.png; clear; echo do''ne");
  await expect.poll(() => readScreen(page)).toBe("done\n$");
  const image = readFileSync(join(repository, "pasted.png"));
  expect(image.toString("latin1", 1, 4)).toBe("PNG");
  expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([3, 2]);

  await copyImage();
  await page.route(/\/api\/terminals\/images/, (route) => route.abort());
  await page.keyboard.press("Control+v");
  const modal = page.getByRole("dialog", { name: "Could not paste the image" });
  await expect(modal.getByRole("alert")).toHaveText("The server could not save this");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(workbench.viewInput(AREA, "Terminal 1")).toBeFocused();
});

test("a program can select text with the mouse itself, and Shift selects it in the terminal", async ({
  page,
  workbench,
  repository,
}) => {
  await openTerminal(page, workbench);
  const file = join(repository, "input");
  // It is told about the mouse and the focus.
  await run(page, "clear; printf 'text\\e[?1002;1004;1006h'; cat > input");
  await expect.poll(() => readScreen(page, { withShift: true })).toBe("text");

  const box = await findScreen(page).boundingBox();
  if (!box) throw new Error("the terminal is not visible");
  await page.mouse.move(box.x + 1, box.y + 1);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 1);
  await page.mouse.up();
  await workbench.menuButton("File").focus();
  await workbench.viewInput(AREA, "Terminal 1").focus();
  await page.keyboard.press("Enter");
  // Without the places. If it lost the focus while the button is down, it would stop to select.
  const read = () => readFileSync(file, "utf8").trim().replace(/;\d+/g, "").split("\x1b[").slice(1);
  await expect.poll(read).toEqual(["<0M", "<32M", "<0m", "O", "I"]);
});

test("the shell is not told about the mouse while a tab gets what a program with the mouse has left there", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  const box = await findScreen(page).boundingBox();
  if (!box) throw new Error("the terminal is not visible");
  await page.mouse.move(0, 0);
  await run(page, "clear; printf '\\e[?1003;1006h'");
  // What comes after another size is sent on its own.
  await page.setViewportSize({ width: 1000, height: 720 });
  await expect.poll(async () => (await findScreen(page).boundingBox())?.width).toBeLessThan(box.width);
  await run(page, "printf '\\e[?1003;1006l'; clear");
  await openTerminal(page, workbench, 2);

  const { promise: isReleased, resolve: release } = Promise.withResolvers<void>();
  let isHeld = false;
  await page.routeWebSocket(/\/api\/terminals/, (route) => {
    const server = route.connectToServer();
    server.onMessage((message) => {
      isHeld ||= message.includes("\x1b[?1003;1006l");
      if (isHeld) void isReleased.then(() => route.send(message));
      else route.send(message);
    });
  });
  await workbench.bottomTab(1).click();
  await expect.poll(() => isHeld).toBe(true);
  await expect(workbench.viewInput(AREA, "Terminal 1")).toBeFocused();
  await page.mouse.move(box.x + 1, box.y + 1);
  await page.mouse.move(box.x + 100, box.y + 50, { steps: 5 });
  await page.mouse.wheel(0, 100);
  // The keys are for the shell all the while.
  await run(page, "echo do''ne");
  release();
  await expect.poll(() => readScreen(page)).toBe("$ echo do''ne\ndone\n$");
});

test("what the user selects only goes on the clipboard with a key, unless the preferences say otherwise", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  const write = (text: string) => page.evaluate((text) => navigator.clipboard.writeText(text), text);
  /** Longer than it takes the program to copy something. */
  const expectToStay = async (text: string) => {
    await page.waitForTimeout(500);
    expect(await read()).toBe(text);
  };
  // It copies a number, which is another one each time that the button is released.
  const copy = "((++n)); printf '\\e]52;c;%s\\a' $(printf copy-$n | base64)";
  await run(page, `clear; stty -echo; printf 'text\\e[?1002;1006h'; while read -rd m; do ${copy}; done`);
  await expect.poll(() => readScreen(page, { withShift: true })).toBe("text");

  await write("before");
  await drag(page);
  await expectToStay("before");
  await page.keyboard.press("Control+c");
  await expect.poll(read).toBe("copy-1");
  // The key was not for the program, which still runs.
  await drag(page);
  await expectToStay("copy-1");
  await page.keyboard.press("Meta+c");
  await expect.poll(read).toBe("copy-2");
  // Another key takes the selection away.
  await drag(page);
  await expectToStay("copy-2");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Alt+c");
  await expectToStay("copy-2");

  const { modal, categories, copyOnSelectSwitch } = await workbench.openPreferences();
  await categories.filter({ hasText: "Terminal" }).click();
  await expect(copyOnSelectSwitch).not.toBeChecked();
  await copyOnSelectSwitch.click();
  await expect(copyOnSelectSwitch).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await drag(page);
  await expect.poll(read).toBe("copy-4");

  // With Shift, and without such a program, the terminal selects.
  await page.keyboard.down("Shift");
  await drag(page);
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await read()).trimEnd()).toBe("text");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+c");
  await run(page, "stty echo; printf '\\e[?1002;1006l'; clear; echo do''ne");
  await expect
    .poll(async () => {
      await drag(page);
      return (await read()).trimEnd();
    })
    .toBe("done");
});

test("the terminal does not copy what the user selects in it before a key", async ({ page, workbench }) => {
  await openTerminal(page, workbench);
  await run(page, "clear; echo do''ne");
  await expect.poll(() => readScreen(page)).toBe("done\n$");
  await page.evaluate(() => navigator.clipboard.writeText("before"));
  await drag(page);
  await page.waitForTimeout(500);
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  expect(await read()).toBe("before");
  await page.keyboard.press("Control+c");
  await expect.poll(async () => (await read()).trimEnd()).toBe("done");
});

test("a program gets one answer when it asks for something, also with two windows", async ({
  page,
  workbench,
}) => {
  await openTerminal(page, workbench);
  const other = await openOther(page);
  await page.bringToFront();
  // Where the cursor is. More than one answer would still be there for the second time.
  const ask = `IFS= read -s -d R -t 1 answer; echo "[\${answer#*[}]"`;
  await run(page, `clear; printf '\\e[6n'; ${ask}; ${ask}`);
  await expect.poll(() => readScreen(page)).toBe("[1;1]\n[]\n$");
  await other.page.close();
});

test("a program that prints without end can be stopped", async ({ page, workbench }) => {
  await openTerminal(page, workbench);
  await run(page, "yes");
  // Long enough for the page to be far behind.
  await page.waitForTimeout(1500);
  await page.keyboard.press("Control+c");
  await run(page, "clear; echo do''ne");
  await expect.poll(() => readScreen(page)).toBe("done\n$");
});

test("it says so when there can be no shell", async ({ workbench, repository }) => {
  renameSync(repository, `${repository}-moved`);
  await workbench.newTabButton(AREA).click();
  await expect(workbench.view(AREA).getByRole("alert")).toHaveText("The server could not start the shell");
});

test("a terminal does not show before it has a size", async ({ page, workbench }) => {
  const { promise: isReleased, resolve: release } = Promise.withResolvers<void>();
  await page.routeWebSocket(/\/api\/terminals/, (route) => {
    const server = route.connectToServer();
    server.onMessage((message) => void isReleased.then(() => route.send(message)));
  });
  await workbench.addTerminal();
  const canvas = page.locator(".terminal-screen canvas");
  await expect(canvas).toHaveCSS("opacity", "0");
  release();
  await expect(canvas).toHaveCSS("opacity", "1");
});

test("a click in a terminal closes any menu, and gives the terminal the focus", async ({
  page,
  workbench,
}) => {
  const main = "Main section";
  await expect(findScreen(page)).toBeVisible();
  await workbench.addBuffer();
  const menus = {
    "the plus button": () => workbench.newTabButton(main).click(),
    "the room next to the plus button": () =>
      workbench.tabSpace(main).click({ button: "right", position: { x: 200, y: 18 } }),
    "a tab": () => workbench.tabs(main).first().click({ button: "right" }),
    "a session": () => workbench.sessions().first().click({ button: "right" }),
    "the worktree": () => page.locator(".worktree").click({ button: "right" }),
    "the top bar": () => workbench.menuButton("File").click(),
  };
  for (const [name, open] of Object.entries(menus)) {
    await test.step(name, async () => {
      await open();
      await expect(page.getByRole("menu")).toHaveCount(1);
      await workbench.viewContent(AREA, SHELL).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
      // Longer than it takes for a menu to give the focus back to what had it.
      await page.waitForTimeout(100);
      await expect(workbench.viewInput(AREA, SHELL)).toBeFocused();
    });
  }
});
