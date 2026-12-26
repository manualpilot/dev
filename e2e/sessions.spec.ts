import type { Page } from "@playwright/test";
import { expect, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";
const BOTTOM = "Bottom panel";

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
});

async function addWorkspace(page: Page, name: string) {
  const response = await page.request.post("/api/workspaces", { data: { name, directory: process.cwd() } });
  expect(response.ok()).toBe(true);
}

async function addSessions(workbench: Workbench, upTo: number) {
  for (let count = (await workbench.sessions().count()) + 1; count <= upTo; count++) {
    await workbench.newSessionButton().click();
    await expect(workbench.sessions()).toHaveCount(count);
  }
}

/** Expects the session in a place in the bar, counting from 0, to be the only one that shows. */
async function expectCurrent(workbench: Workbench, index: number) {
  await expect(workbench.sessions().nth(index)).toHaveAttribute("aria-pressed", "true");
  await expect(workbench.bar("top").locator('[aria-pressed="true"]')).toHaveCount(1);
}

/** Expects these counts on the sessions, from left to right, without a reason for the page to look for them. */
async function expectCounts(workbench: Workbench, counts: string[]) {
  await expect.poll(() => workbench.sessionCounts()).toEqual(counts);
}

async function expectNewSession(workbench: Workbench) {
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await expect(workbench.tabs(BOTTOM)).toHaveCount(0);
  await expect.poll(() => workbench.size("Left panel")).toBe(260);
  await expect.poll(() => workbench.size("Right panel")).toBe(300);
  await expect.poll(() => workbench.size("Bottom panel")).toBe(220);
}

test("a workspace opens with one session, without tabs and with panels of the default size", async ({
  page,
  workbench,
}) => {
  await expect(workbench.sessions()).toHaveText(["1"]);
  await expectCurrent(workbench, 0);
  await expectNewSession(workbench);

  await page.reload();
  await expect(workbench.sessions()).toHaveText(["1"]);
});

test("the sessions are on the right of the top bar", async ({ page, workbench }) => {
  await addSessions(workbench, 2);
  const boxes = [workbench.sessions().nth(0), workbench.sessions().nth(1), workbench.newSessionButton()];
  const [first, second, plus] = await Promise.all(boxes.map((button) => button.boundingBox()));
  if (!first || !second || !plus) throw new Error("the buttons are not visible");
  expect(second.x).toBe(first.x + first.width + 4);
  expect(plus.x).toBe(second.x + second.width + 4);
  expect(plus.x + plus.width).toBe((page.viewportSize()?.width ?? 0) - 4);

  // How far the middle of the name is from the middle of its button.
  const offset = await workbench
    .sessions()
    .nth(0)
    .evaluate((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const [text, box] = [range.getBoundingClientRect(), button.getBoundingClientRect()];
      return Math.abs(text.top + text.height / 2 - (box.top + box.height / 2));
    });
  expect(offset).toBeLessThanOrEqual(1);
});

test("every session has its own tabs and panel sizes, and a new one starts afresh", async ({
  page,
  workbench,
}) => {
  await workbench.openTabs();
  await workbench.mainTab(2).click();
  await workbench.drag("Left panel", 40);
  await workbench.drag("Right panel", -40);
  await workbench.drag(BOTTOM, -40);
  await expect.poll(() => workbench.size(BOTTOM)).toBe(260);

  await workbench.newSessionButton().click();
  await expect(workbench.sessions()).toHaveText(["1", "2"]);
  await expectCurrent(workbench, 1);
  await expectNewSession(workbench);
  await workbench.newTabButton(MAIN).click();
  await workbench.closeButton(BOTTOM).click();
  await workbench.icon("Left panel", 1).click();
  await expect(workbench.panel("Left panel")).toHaveCount(0);

  const expectFirst = async () => {
    await expect(workbench.tabs(MAIN)).toHaveText(["Main view 1", "Main view 2", "Main view 3"]);
    await expect(workbench.mainTab(2)).toHaveAttribute("aria-selected", "true");
    await expect(workbench.tabs(BOTTOM)).toHaveCount(3);
    await expect.poll(() => workbench.size("Left panel")).toBe(300);
    await expect.poll(() => workbench.size("Right panel")).toBe(340);
    await expect.poll(() => workbench.size(BOTTOM)).toBe(260);
  };
  await workbench.sessions().nth(0).click();
  await expectCurrent(workbench, 0);
  await expectFirst();
  await page.reload();
  await expectFirst();

  await workbench.sessions().nth(1).click();
  await expect(workbench.tabs(MAIN)).toHaveText(["Main view 1"]);
  await expect(workbench.panel(BOTTOM)).toHaveCount(0);
  await expect(workbench.panel("Left panel")).toHaveCount(0);
});

test("the icons are in the same order in every session", async ({ page, workbench }) => {
  await workbench.dragIcon(["left", 0], ["left", 2]);
  await page.mouse.up();
  await workbench.newSessionButton().click();
  await expectCurrent(workbench, 1);
  const names = () => workbench.icons("left").evaluateAll((icons) => icons.map((icon) => icon.ariaLabel));
  await expect.poll(names).toEqual(["Left view 2", "Left view 3", "Left view 1"]);
});

test("the page is never empty while it switches", async ({ page, workbench }) => {
  await addSessions(workbench, 2);
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector("main")) document.title = "empty";
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await workbench.newTabButton(MAIN).click();
  for (const [index, tabs] of [
    [0, 0],
    [1, 1],
    [0, 0],
  ] as const) {
    await workbench.sessions().nth(index).click();
    await expect(workbench.tabs(MAIN)).toHaveCount(tabs);
    await expect(workbench.sessions().nth(index)).toBeFocused();
  }
  await expect(page).toHaveTitle("e2e - Develop");
});

test.describe("renaming", () => {
  test("is in the context menu, and Enter saves the name", async ({ page, workbench }) => {
    await addSessions(workbench, 2);
    // Also for one that is not showing, which stays that way.
    await workbench.renameSession(0);
    const input = workbench.sessionNameInput();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(input).toHaveValue("1");
    // The old name is selected, so typing replaces it.
    await page.keyboard.type("Fix the bug");
    await page.keyboard.press("Enter");
    await expect(input).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["Fix the bug", "2"]);
    await expect(workbench.sessions().nth(0)).toBeFocused();
    await expectCurrent(workbench, 1);

    await page.reload();
    await expect(workbench.sessions()).toHaveText(["Fix the bug", "2"]);
  });

  test("does not start with a double click or F2", async ({ workbench }) => {
    await workbench.sessions().nth(0).dblclick();
    await workbench.sessions().nth(0).press("F2");
    await expect(workbench.sessionNameInput()).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["1"]);
  });

  test("keeps the old name after Escape", async ({ page, workbench }) => {
    await workbench.renameSession(0);
    await page.keyboard.type("nope");
    await page.keyboard.press("Escape");
    await expect(workbench.sessions()).toHaveText(["1"]);
    await expect(workbench.sessions().nth(0)).toBeFocused();
    await page.reload();
    await expect(workbench.sessions()).toHaveText(["1"]);
  });

  test("saves the name when the field loses the focus, which stays where it went", async ({
    page,
    workbench,
  }) => {
    await workbench.newTabButton(MAIN).click();
    await workbench.renameSession(0);
    await page.keyboard.type("mine");
    await workbench.mainTab(1).click();
    await expect(workbench.sessions()).toHaveText(["mine"]);
    await expect(workbench.mainTab(1)).toBeFocused();
  });

  test("to nothing keeps the old name", async ({ page, workbench }) => {
    await workbench.renameSession(0);
    await page.keyboard.type("  ");
    await page.keyboard.press("Enter");
    await expect(workbench.sessions()).toHaveText(["1"]);
  });

  test("does not change the number that the next session gets", async ({ page, workbench }) => {
    await addSessions(workbench, 2);
    await workbench.renameSession(1);
    await page.keyboard.type("mine");
    await page.keyboard.press("Enter");
    await expect(workbench.sessions()).toHaveText(["1", "mine"]);
    await addSessions(workbench, 3);
    await expect(workbench.sessions()).toHaveText(["1", "mine", "3"]);
  });

  test("leaves the field open when the server fails", async ({ page, workbench }) => {
    await page.route("**/sessions/*", (route) => route.abort());
    await workbench.renameSession(0);
    await page.keyboard.type("mine");
    await page.keyboard.press("Enter");
    const input = workbench.sessionNameInput();
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toHaveValue("mine");

    await page.unroute("**/sessions/*");
    await input.press("Enter");
    await expect(workbench.sessions()).toHaveText(["mine"]);
  });
});

test("a session has the count of the windows that have it open, which stays up to date", async ({
  context,
  page,
  workbench,
}) => {
  await expectCounts(workbench, ["1"]);
  await addSessions(workbench, 2);
  await expectCounts(workbench, ["", "1"]);
  await workbench.sessions().nth(0).click();
  await expectCounts(workbench, ["1", ""]);

  const other = new Workbench(await context.newPage());
  await other.open();
  await expectCounts(workbench, ["2", ""]);
  await expectCounts(other, ["2", ""]);
  await other.sessions().nth(1).click();
  await expectCounts(workbench, ["1", "1"]);
  await expectCounts(other, ["1", "1"]);

  const third = await context.newPage();
  await new Workbench(third).open();
  await expectCounts(workbench, ["1", "2"]);
  await third.close();
  await expectCounts(workbench, ["1", "1"]);
  await page.reload();
  await expectCounts(workbench, ["1", "1"]);
  await expectCounts(other, ["1", "1"]);
});

test("the count is in full view, does not move the buttons, and lets clicks through", async ({
  context,
  page,
  workbench,
}) => {
  await addSessions(workbench, 2);
  await expectCounts(workbench, ["", "1"]);
  const boxes = () => Promise.all([0, 1].map((index) => workbench.sessions().nth(index).boundingBox()));
  const before = await boxes();
  const indicators = workbench.bar("top").locator(".session-indicator");
  await expect(indicators).toBeInViewport({ ratio: 1 });

  const other = new Workbench(await context.newPage());
  await other.open();
  await other.sessions().nth(0).click();
  await expectCounts(workbench, ["1", "1"]);
  expect(await boxes()).toEqual(before);
  for (const indicator of await indicators.all()) await expect(indicator).toBeInViewport({ ratio: 1 });

  const box = await indicators.nth(0).boundingBox();
  const button = before[0];
  if (!box || !button) throw new Error("the count is not visible");
  await page.mouse.click(box.x + 3, button.y + 3);
  await expectCurrent(workbench, 0);
});

test("sessions and the button for a new one have no tooltip", async ({ page, workbench }) => {
  await workbench.renameSession(0);
  await page.keyboard.type("a name that is much too long to fit in the button");
  await page.keyboard.press("Enter");
  for (const button of [workbench.sessions().nth(0), workbench.newSessionButton()]) {
    await button.hover();
    // Longer than a tooltip takes to show.
    await page.waitForTimeout(300);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await expect(button).not.toHaveAttribute("title");
  }
});

test.describe("the context menu", () => {
  test("opens at the pointer, for one session at a time", async ({ page, workbench }) => {
    await addSessions(workbench, 2);
    await workbench.openSessionMenu(0);
    const menu = page.getByRole("menu");
    const first = page.getByRole("menu", { name: "Session 1" });
    const second = page.getByRole("menu", { name: "Session 2" });
    const [button, box] = [await workbench.sessions().nth(0).boundingBox(), await menu.boundingBox()];
    if (!button || !box) throw new Error("the menu is not visible");
    expect(Math.abs(box.y - (button.y + button.height / 2))).toBeLessThan(6);

    await workbench.openSessionMenu(1);
    await expect(first).toHaveCount(0);
    await expect(second).toBeVisible();
    // It does not switch to the session.
    await workbench.openSessionMenu(0);
    await expectCurrent(workbench, 1);

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(workbench.sessions().nth(0)).toBeFocused();
    await workbench.openSessionMenu(0);
    await workbench.newTabButton(MAIN).click();
    await expect(menu).toHaveCount(0);
  });

  test("works with the keyboard", async ({ page, workbench }) => {
    await workbench.openSessionMenu(0);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(workbench.sessionNameInput()).toBeFocused();
    await page.keyboard.type("mine");
    await page.keyboard.press("Enter");
    await expect(workbench.sessions()).toHaveText(["mine"]);
  });
});

test.describe("closing", () => {
  test("the current session moves to the next one, or else the one before", async ({ page, workbench }) => {
    await addSessions(workbench, 4);
    await workbench.newTabButton(MAIN).click();
    await expect(workbench.tabs(MAIN)).toHaveCount(1);
    await workbench.sessions().nth(1).click();

    await (await workbench.openSessionMenu(1)).close.click();
    await expect(workbench.sessions()).toHaveText(["1", "3", "4"]);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expectCurrent(workbench, 1);
    await expect(workbench.sessions().nth(1)).toBeFocused();
    await expect(workbench.tabs(MAIN)).toHaveCount(0);

    await workbench.sessions().nth(2).click();
    await expect(workbench.tabs(MAIN)).toHaveCount(1);
    await (await workbench.openSessionMenu(2)).close.click();
    await expect(workbench.sessions()).toHaveText(["1", "3"]);
    await expectCurrent(workbench, 1);
    await expect(workbench.tabs(MAIN)).toHaveCount(0);

    await page.reload();
    await expect(workbench.sessions()).toHaveText(["1", "3"]);
    await expectCurrent(workbench, 1);
  });

  test("another session leaves the current one as it is", async ({ workbench }) => {
    await addSessions(workbench, 3);
    await workbench.newTabButton(MAIN).click();
    await (await workbench.openSessionMenu(0)).close.click();
    await expect(workbench.sessions()).toHaveText(["2", "3"]);
    await expectCurrent(workbench, 1);
    await expect(workbench.tabs(MAIN)).toHaveCount(1);
  });

  test("the only session starts a new one", async ({ workbench }) => {
    await workbench.openTabs();
    await workbench.drag("Left panel", 40);
    await (await workbench.openSessionMenu(0)).close.click();
    await expectNewSession(workbench);
    await expect(workbench.sessions()).toHaveText(["1"]);
    await expectCurrent(workbench, 0);
  });

  test("a session that others have open takes a confirmation", async ({ context, page, workbench }) => {
    await addSessions(workbench, 3);
    await workbench.sessions().nth(1).click();
    const [other, third] = [new Workbench(await context.newPage()), new Workbench(await context.newPage())];
    for (const viewer of [other, third]) {
      await viewer.open();
      await expectCurrent(viewer, 1);
    }

    const modal = page.getByRole("dialog", { name: "Close session 2?" });
    await (await workbench.openSessionMenu(1)).close.click();
    await expect(modal).toContainText("2 others are connected");
    await expect(modal.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["1", "2", "3"]);
    await expect(workbench.sessions().nth(1)).toBeFocused();

    await (await workbench.openSessionMenu(1)).close.click();
    await modal.getByRole("button", { name: "Close session" }).click();
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["1", "3"]);
    await expect(workbench.sessions().nth(1)).toBeFocused();
    // The others go to the next session right away, and what they do there is saved.
    for (const viewer of [workbench, other, third]) {
      await expect(viewer.sessions()).toHaveText(["1", "3"]);
      await expectCurrent(viewer, 1);
    }
    await other.newTabButton(MAIN).click();
    await expect(workbench.tabs(MAIN)).toHaveCount(1);
  });

  test("a session that others have left takes no confirmation", async ({ context, page, workbench }) => {
    await addSessions(workbench, 2);
    const other = new Workbench(await context.newPage());
    await other.open();
    await expectCurrent(other, 1);
    await other.sessions().nth(0).click();
    await expectCurrent(other, 0);
    await expectCounts(workbench, ["1", "1"]);
    await (await workbench.openSessionMenu(1)).close.click();
    await expect(workbench.sessions()).toHaveText(["1"]);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("says when the server fails", async ({ page, workbench }) => {
    await addSessions(workbench, 2);
    await page.route("**/sessions/*?*", (route) => route.abort());
    await (await workbench.openSessionMenu(1)).close.click();
    const modal = page.getByRole("dialog", { name: "Close session 2?" });
    await expect(modal.getByRole("alert")).toHaveText("The server could not close the session");
    await expect(workbench.sessions()).toHaveText(["1", "2"]);
    await expectCurrent(workbench, 1);

    await page.unroute("**/sessions/*?*");
    await modal.getByRole("button", { name: "Close session" }).click();
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["1"]);
  });
});

test("the button for a new session says when the server fails", async ({ page, workbench }) => {
  await page.route("**/sessions", (route) => route.abort());
  await workbench.newSessionButton().click();
  await expect(page.getByRole("tooltip")).toHaveText("The server could not add the session");
  await expect(workbench.sessions()).toHaveCount(1);
  await page.mouse.move(500, 300);
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  await page.unroute("**/sessions");
  await workbench.newSessionButton().click();
  await expect(workbench.sessions()).toHaveText(["1", "2"]);
});

test("every window stays on its own session, and a new one starts on the last picked", async ({
  context,
  page,
  workbench,
}) => {
  await addSessions(workbench, 3);
  await workbench.sessions().nth(1).click();
  await expectCurrent(workbench, 1);

  const other = new Workbench(await context.newPage());
  await other.open();
  await expectCurrent(other, 1);
  await other.sessions().nth(2).click();
  await expectCurrent(other, 2);
  await other.newTabButton(MAIN).click();
  await expect(other.tabs(MAIN)).toHaveCount(1);

  await expectCurrent(workbench, 1);
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await page.reload();
  await expectCurrent(workbench, 1);
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
});

test("sessions that are added, renamed or closed in another window show right away", async ({
  context,
  page,
  workbench,
}) => {
  const other = new Workbench(await context.newPage());
  await other.open();
  await addSessions(other, 3);
  await expect(workbench.sessions()).toHaveText(["1", "2", "3"]);
  await expectCurrent(workbench, 0);
  await other.renameSession(1);
  await other.sessionNameInput().fill("mine");
  await other.sessionNameInput().press("Enter");
  for (const viewer of [workbench, other]) await expect(viewer.sessions()).toHaveText(["1", "mine", "3"]);
  await (await other.openSessionMenu(1)).close.click();
  await expect(workbench.sessions()).toHaveText(["1", "3"]);
  await expectCurrent(workbench, 0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("every workspace has its own sessions", async ({ page, workbench }) => {
  await addSessions(workbench, 2);
  await workbench.newTabButton(MAIN).click();
  await expect(workbench.tabs(MAIN)).toHaveCount(1);

  await addWorkspace(page, "second");
  await workbench.open("/second");
  await expect(workbench.sessions()).toHaveText(["1"]);
  await expectNewSession(workbench);

  await workbench.open();
  await expect(workbench.sessions()).toHaveText(["1", "2"]);
  await expectCurrent(workbench, 1);
  await expect(workbench.tabs(MAIN)).toHaveCount(1);
});

test("sessions that do not fit scroll, and the current one comes into view", async ({ page, workbench }) => {
  await page.setViewportSize({ width: 500, height: 600 });
  await workbench.renameSession(0);
  await page.keyboard.type("a name that is much too long to fit in the button");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await workbench.sessions().nth(0).boundingBox())?.width).toBe(160);

  // Up to a pixel of the 26 can be missing, as the list does not scroll by less than that.
  const inView = { ratio: 0.96 };
  await addSessions(workbench, 15);
  await expect(workbench.sessions().nth(14)).toBeInViewport(inView);
  await expect(workbench.sessions().nth(0)).not.toBeInViewport();
  await expect(workbench.newSessionButton()).toBeInViewport({ ratio: 1 });
  await expect(workbench.menuButton("Help")).toBeInViewport({ ratio: 1 });
  await page.reload();
  await expect(workbench.sessions().nth(14)).toBeInViewport(inView);
});
