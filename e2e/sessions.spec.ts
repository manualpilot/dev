import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { git } from "../packages/server/src/test-repository.ts";
import { expect, SHELL, test, WORKSPACE, Workbench } from "./fixtures.ts";

const MAIN = "Main section";
const BOTTOM = "Bottom panel";

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
});

async function addWorkspace(page: Page, name: string, directory: string) {
  const response = await page.request.post("/api/workspaces", { data: { name, directory } });
  expect(response.ok()).toBe(true);
}

/** Adds sessions until there are this many. Each has its place as its name, except for the first one. */
async function addSessions(workbench: Workbench, upTo: number) {
  for (let count = (await workbench.sessions().count()) + 1; count <= upTo; count++) {
    await workbench.addSession(String(count));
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
  await expect(workbench.tabs(BOTTOM)).toHaveText([SHELL]);
  await expect(workbench.viewContent(BOTTOM, SHELL)).toBeVisible();
  await expect.poll(() => workbench.size("Left panel")).toBe(260);
  await expect(workbench.panel("Right panel")).toHaveCount(0);
  await expect.poll(() => workbench.size("Bottom panel")).toBe(220);
}

test("a workspace opens with one session, with a terminal in the bottom panel and panels of the default size", async ({
  page,
  workbench,
}) => {
  await expect(workbench.sessions()).toHaveText(["main"]);
  await expectCurrent(workbench, 0);
  await expectNewSession(workbench);

  await page.reload();
  await expect(workbench.sessions()).toHaveText(["main"]);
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
  await workbench.openRightPanel();
  await workbench.drag("Right panel", -40);
  await workbench.drag(BOTTOM, -40);
  await expect.poll(() => workbench.size(BOTTOM)).toBe(260);

  await workbench.addSession("2");
  await expect(workbench.sessions()).toHaveText(["main", "2"]);
  await expectCurrent(workbench, 1);
  await expectNewSession(workbench);
  await workbench.addTab(MAIN, 1);
  await workbench.closeButton(BOTTOM).click();
  await workbench.icon("Left panel").click();
  await expect(workbench.panel("Left panel")).toHaveCount(0);

  const expectFirst = async () => {
    await expect(workbench.tabs(MAIN)).toHaveText(["file-1", "file-2", "file-3"]);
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
  await expect(workbench.tabs(MAIN)).toHaveText(["file-1"]);
  await expect(workbench.panel(BOTTOM)).toHaveCount(0);
  await expect(workbench.panel("Left panel")).toHaveCount(0);
});

test("the icons are in the same order in every session", async ({ workbench }) => {
  await workbench.bringOtherIcon("Left panel");
  await workbench.addSession("2");
  await expectCurrent(workbench, 1);
  const names = () => workbench.icons("left").evaluateAll((icons) => icons.map((icon) => icon.ariaLabel));
  await expect.poll(names).toEqual(["Data Sources", "Worktree", "Search"]);
});

test("the page is never empty while it switches", async ({ page, workbench }) => {
  await addSessions(workbench, 2);
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector("main")) document.title = "empty";
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await workbench.addTab(MAIN, 1);
  for (const [index, tabs] of [
    [0, 0],
    [1, 1],
    [0, 0],
  ] as const) {
    await workbench.sessions().nth(index).click();
    await expect(workbench.tabs(MAIN)).toHaveCount(tabs);
    await expect(workbench.sessions().nth(index)).toBeFocused();
  }
  await expect(page).toHaveTitle("e2e - mp-dev");
});

test("a loader shows until the server has sent the session", async ({ page, workbench }) => {
  await addSessions(workbench, 2);
  let held = Promise.resolve();
  await page.routeWebSocket(/\/api\/documents/, async (socket) => {
    await held;
    socket.connectToServer();
  });
  // Only connections from after a load go through the route.
  await workbench.open();
  await workbench.addTab(MAIN, 1);
  const loader = page.getByRole("status", { name: "Loading session" });
  await expect(loader).toHaveCount(0);

  const { promise, resolve: release } = Promise.withResolvers<void>();
  held = promise;
  await workbench.sessions().nth(0).click();
  await expect(loader).toBeVisible();
  await expect(loader).toHaveCSS("opacity", "1");
  await expect(workbench.tabs(MAIN)).toHaveCount(1);
  release();
  await expect(loader).toHaveCount(0);
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
});

test.describe("renaming", () => {
  test("is in the context menu, and Enter saves the name", async ({ page, workbench }) => {
    await addSessions(workbench, 2);
    // Also for one that is not showing, which stays that way.
    await workbench.renameSession(0);
    const input = workbench.sessionNameInput();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(input).toHaveValue("main");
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
    await expect(workbench.sessions()).toHaveText(["main"]);
  });

  test("keeps the old name after Escape", async ({ page, workbench }) => {
    await workbench.renameSession(0);
    await page.keyboard.type("nope");
    await page.keyboard.press("Escape");
    await expect(workbench.sessions()).toHaveText(["main"]);
    await expect(workbench.sessions().nth(0)).toBeFocused();
    await page.reload();
    await expect(workbench.sessions()).toHaveText(["main"]);
  });

  test("saves the name when the field loses the focus, which stays where it went", async ({
    page,
    workbench,
  }) => {
    await workbench.addTab(MAIN, 1);
    await workbench.renameSession(0);
    await page.keyboard.type("mine");
    await workbench.mainTab(1).click();
    await expect(workbench.sessions()).toHaveText(["mine"]);
    await expect(workbench.viewInput(MAIN, "file-1")).toBeFocused();
  });

  test("to nothing keeps the old name", async ({ page, workbench }) => {
    await workbench.renameSession(0);
    await page.keyboard.type("  ");
    await page.keyboard.press("Enter");
    await expect(workbench.sessions()).toHaveText(["main"]);
  });

  test("does not change the name of the branch", async ({ page, repository, workbench }) => {
    await workbench.renameSession(0);
    await page.keyboard.type("mine");
    await page.keyboard.press("Enter");
    await expect(workbench.sessions()).toHaveText(["mine"]);
    expect(git(repository, "branch", "--show-current")).toBe("main");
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
  await addSessions(workbench, 2);
  await workbench.sessions().nth(0).click();
  await expectCurrent(workbench, 0);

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

test("there are no counts while the workspace has only one window", async ({ context, workbench }) => {
  await addSessions(workbench, 2);
  await expectCounts(workbench, ["", ""]);

  const page = await context.newPage();
  const other = new Workbench(page);
  await other.open();
  await expectCounts(workbench, ["", "2"]);
  await other.sessions().nth(0).click();
  await expectCounts(workbench, ["1", "1"]);
  await page.close();
  await expectCounts(workbench, ["", ""]);
});

test("the count is in full view, does not move the buttons, and lets clicks through", async ({
  context,
  page,
  workbench,
}) => {
  await addSessions(workbench, 2);
  await expectCounts(workbench, ["", ""]);
  const boxes = () => Promise.all([0, 1].map((index) => workbench.sessions().nth(index).boundingBox()));
  const before = await boxes();
  const indicators = workbench.bar("top").locator(".session-indicator");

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
    const first = page.getByRole("menu", { name: "Session main" });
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
    // In the main section, this has a menu of its own.
    await workbench.newTabButton("Bottom panel").click();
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
    await workbench.addTab(MAIN, 1);
    await expect(workbench.tabs(MAIN)).toHaveCount(1);
    await workbench.sessions().nth(1).click();

    await (await workbench.openSessionMenu(1)).close.click();
    await expect(workbench.sessions()).toHaveText(["main", "3", "4"]);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expectCurrent(workbench, 1);
    await expect(workbench.sessions().nth(1)).toBeFocused();
    await expect(workbench.tabs(MAIN)).toHaveCount(0);

    await workbench.sessions().nth(2).click();
    await expect(workbench.tabs(MAIN)).toHaveCount(1);
    await (await workbench.openSessionMenu(2)).close.click();
    await expect(workbench.sessions()).toHaveText(["main", "3"]);
    await expectCurrent(workbench, 1);
    await expect(workbench.tabs(MAIN)).toHaveCount(0);

    await page.reload();
    await expect(workbench.sessions()).toHaveText(["main", "3"]);
    await expectCurrent(workbench, 1);
  });

  test("another session leaves the current one as it is", async ({ workbench }) => {
    await addSessions(workbench, 3);
    await workbench.addTab(MAIN, 1);
    await (await workbench.openSessionMenu(0)).close.click();
    await expect(workbench.sessions()).toHaveText(["2", "3"]);
    await expectCurrent(workbench, 1);
    await expect(workbench.tabs(MAIN)).toHaveCount(1);
  });

  test("the last session closes the workspace, in every window", async ({ context, page, workbench }) => {
    await workbench.openTabs();
    await workbench.drag("Left panel", 40);
    const other = await context.newPage();
    await new Workbench(other).open();
    await (await workbench.openSessionMenu(0)).close.click();
    await page
      .getByRole("dialog", { name: "Close session main?" })
      .getByRole("button", { name: "Close session" })
      .click();
    for (const window of [page, other]) {
      await expect(window).toHaveURL("/");
      await expect(window.getByRole("dialog", { name: "Workspaces" })).toBeVisible();
    }

    await page.getByRole("dialog", { name: "Workspaces" }).getByRole("link", { name: "Open" }).click();
    await expectNewSession(workbench);
    await expect(workbench.sessions()).toHaveText(["main"]);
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
    await expect(workbench.sessions()).toHaveText(["main", "2", "3"]);
    await expect(workbench.sessions().nth(1)).toBeFocused();

    await (await workbench.openSessionMenu(1)).close.click();
    await modal.getByRole("button", { name: "Close session" }).click();
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "3"]);
    await expect(workbench.sessions().nth(1)).toBeFocused();
    // The others go to the next session right away, and what they do there is saved.
    for (const viewer of [workbench, other, third]) {
      await expect(viewer.sessions()).toHaveText(["main", "3"]);
      await expectCurrent(viewer, 1);
    }
    await other.addTab(MAIN, 1);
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
    await expect(workbench.sessions()).toHaveText(["main"]);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("says when the server fails", async ({ page, workbench }) => {
    await addSessions(workbench, 2);
    await page.route("**/sessions/*?*", (route) => route.abort());
    await (await workbench.openSessionMenu(1)).close.click();
    const modal = page.getByRole("dialog", { name: "Close session 2?" });
    await expect(modal.getByRole("alert")).toHaveText("The server could not close the session");
    await expect(workbench.sessions()).toHaveText(["main", "2"]);
    await expectCurrent(workbench, 1);

    await page.unroute("**/sessions/*?*");
    await modal.getByRole("button", { name: "Close session" }).click();
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main"]);
  });
});

test.describe("adding", () => {
  test("a new branch makes a worktree for it, in the default place", async ({ page, root, workbench }) => {
    await workbench.newSessionButton().click();
    const { modal, branchInput, worktreeInput, addButton } = workbench.newSession();
    await expect(branchInput).toBeFocused();
    await expect(worktreeInput).toHaveValue("");
    await page.keyboard.type("feature/a");
    const worktree = join(root, "config/mp-dev/worktrees/e2e-feature-a");
    await expect(worktreeInput).toHaveValue(worktree);
    await addButton.click();

    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "feature/a"]);
    await expectCurrent(workbench, 1);
    expect(git(worktree, "branch", "--show-current")).toBe("feature/a");
  });

  test("the worktree can go in another place, which stays when the branch changes", async ({
    root,
    workbench,
  }) => {
    await workbench.newSessionButton().click();
    const { modal, branchInput, worktreeInput } = workbench.newSession();
    const worktree = join(root, "mine");
    await branchInput.fill("a");
    await worktreeInput.fill(worktree);
    await branchInput.fill("b");
    await expect(worktreeInput).toHaveValue(worktree);
    await branchInput.press("Enter");
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "b"]);
    expect(git(worktree, "branch", "--show-current")).toBe("b");
    expect(existsSync(join(root, "config"))).toBe(false);
  });

  test("an existing branch can be picked, and its worktree is used if it has one", async ({
    page,
    repository,
    root,
    workbench,
  }) => {
    const worktree = join(root, "there-already");
    git(repository, "worktree", "add", "-b", "with", worktree);
    git(repository, "branch", "without");
    await workbench.newSessionButton().click();
    const { modal, branchInput, branchOptions, worktreeInput, addButton } = workbench.newSession();
    await expect(branchInput).toBeFocused();
    await expect(branchOptions).toHaveCount(0);
    await branchInput.click();
    await expect(branchOptions).toHaveText(["main", "with", "without"]);
    await expect(branchOptions.and(page.locator("[aria-disabled]"))).toHaveText(["main"]);

    await branchOptions.filter({ hasText: /^without$/ }).click();
    await expect(branchInput).toHaveValue("without");
    await expect(branchOptions).toHaveCount(0);
    const defaultPath = join(root, "config/mp-dev/worktrees/e2e-without");
    await expect(worktreeInput).toHaveValue(defaultPath);
    await expect(worktreeInput).toBeEnabled();
    await branchInput.fill("WITH");
    await expect(branchOptions).toHaveText(["with", "without"]);
    await branchInput.press("ArrowDown");
    await branchInput.press("Enter");
    await expect(branchInput).toHaveValue("with");
    await expect(worktreeInput).toHaveValue(worktree);
    await expect(worktreeInput).toBeDisabled();
    await expect(worktreeInput).not.toHaveAccessibleDescription(/not empty/);
    await addButton.click();
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "with"]);

    // It does not have to come from the list.
    await workbench.newSessionButton().click();
    await branchInput.fill("without");
    await branchInput.press("Enter");
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "with", "without"]);
    expect(git(defaultPath, "branch", "--show-current")).toBe("without");
  });

  test("a new branch can have a name that is in that of another", async ({ repository, root, workbench }) => {
    git(repository, "branch", "feature");
    await workbench.newSessionButton().click();
    const { modal, branchInput, branchOptions, worktreeInput } = workbench.newSession();
    await branchInput.fill("main");
    await expect(worktreeInput).toHaveValue(repository);
    await expect(worktreeInput).toBeDisabled();
    await branchInput.fill("feat");
    await expect(branchOptions).toHaveText(["feature"]);
    const worktree = join(root, "config/mp-dev/worktrees/e2e-feat");
    await expect(worktreeInput).toHaveValue(worktree);
    await expect(worktreeInput).toBeEnabled();
    await branchInput.press("Enter");
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "feat"]);
    expect(git(worktree, "branch", "--show-current")).toBe("feat");
  });

  test("a branch that is open in a session cannot be opened in another", async ({
    page,
    repository,
    workbench,
  }) => {
    git(repository, "branch", "ab");
    await workbench.addSession("a");
    await workbench.newSessionButton().click();
    const { modal, branchInput, branchOptions } = workbench.newSession();
    await branchInput.fill("a");
    const disabled = branchOptions.and(page.locator("[aria-disabled]"));
    await expect(branchOptions).toHaveText(["a", "ab", "main"]);
    await expect(disabled).toHaveText(["a", "main"]);
    // The list moves right after it opens. A hover waits for that, but a forced click could miss and close it.
    await disabled.last().hover();
    await disabled.last().click({ force: true });
    await expect(disabled).toHaveText(["a", "main"]);
    await expect(branchInput).toHaveValue("a");
    // The keyboard skips them.
    await branchInput.press("ArrowDown");
    await branchInput.press("Enter");
    await expect(branchInput).toHaveValue("ab");
    await branchInput.fill("a");
    await branchInput.press("Enter");
    await expect(branchInput).toHaveAccessibleDescription("This branch is already open in a session");
    await expect(branchInput).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "a"]);

    // Once that is closed, it can.
    await (await workbench.openSessionMenu(1)).close.click();
    await expect(workbench.sessions()).toHaveText(["main"]);
    await workbench.addSession("a");
    await expect(workbench.sessions()).toHaveText(["main", "a"]);
  });

  test("the worktree cannot go in a directory with files", async ({ root, workbench }) => {
    const defaultPath = join(root, "config/mp-dev/worktrees/e2e-new");
    const full = join(root, "full");
    const empty = join(root, "empty");
    for (const path of [defaultPath, full]) mkdirSync(join(path, "something"), { recursive: true });
    mkdirSync(empty);
    await workbench.newSessionButton().click();
    const { modal, branchInput, worktreeInput } = workbench.newSession();
    // The default path may be taken too.
    await branchInput.fill("new");
    await expect(worktreeInput).toHaveAccessibleDescription(`'${defaultPath}' is not empty`);
    await expect(branchInput).toBeFocused();

    await worktreeInput.fill(full);
    await expect(worktreeInput).not.toHaveAccessibleDescription(/not empty/);
    await worktreeInput.press("Tab");
    await expect(worktreeInput).toHaveAccessibleDescription(`'${full}' is not empty`);
    await worktreeInput.press("Enter");
    await expect(worktreeInput).toBeEnabled();
    await expect(worktreeInput).toHaveAccessibleDescription(`'${full}' is not empty`);
    await expect(workbench.sessions()).toHaveText(["main"]);

    await worktreeInput.fill(empty);
    await expect(worktreeInput).not.toHaveAccessibleDescription(/not empty/);
    await worktreeInput.press("Enter");
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "new"]);
    expect(git(empty, "branch", "--show-current")).toBe("new");
  });

  test("shows what is wrong, at the field that it is about", async ({ root, workbench }) => {
    await workbench.newSessionButton().click();
    const { branchInput, branchOptions, worktreeInput, addButton } = workbench.newSession();
    await addButton.click();
    await expect(branchInput).toHaveAccessibleDescription("Enter a branch");
    await expect(branchInput).toBeFocused();
    await expect(branchOptions).toHaveCount(0);
    await branchInput.fill("a b");
    await expect(branchInput).not.toHaveAccessibleDescription("Enter a branch");
    await branchInput.press("Enter");
    await expect(branchInput).toHaveAccessibleDescription("'a b' is not a valid branch name");

    await branchInput.fill("b");
    const path = join(root, "full");
    mkdirSync(join(path, "something"), { recursive: true });
    await worktreeInput.fill(path);
    await worktreeInput.press("Enter");
    await expect(worktreeInput).toHaveAccessibleDescription(`'${path}' is not empty`);
    await expect(worktreeInput).toBeFocused();
    await expect(branchInput).not.toHaveAccessibleDescription(/valid/);
    await worktreeInput.fill("");
    await addButton.click();
    await expect(worktreeInput).toHaveAccessibleDescription("Enter a directory");

    // A branch with a worktree has no use for another path.
    await branchInput.fill("main");
    await expect(worktreeInput).toBeDisabled();
    await expect(worktreeInput).not.toHaveAccessibleDescription("Enter a directory");
    await expect(workbench.sessions()).toHaveText(["main"]);
  });

  test("can be cancelled, and starts afresh the next time", async ({ page, workbench }) => {
    await workbench.newSessionButton().click();
    const { modal, branchInput, branchOptions } = workbench.newSession();
    await branchInput.fill("a");
    await expect(branchOptions).toHaveText(["main"]);
    // The first one is for the list.
    await page.keyboard.press("Escape");
    await expect(branchOptions).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(workbench.newSessionButton()).toBeFocused();
    await workbench.newSessionButton().click();
    await expect(branchInput).toHaveValue("");
    await expect(workbench.sessions()).toHaveText(["main"]);
  });

  test("says when the server fails", async ({ page, workbench }) => {
    await page.route("**/sessions", (route) => route.abort());
    await workbench.newSessionButton().click();
    const { modal, branchInput } = workbench.newSession();
    await branchInput.fill("2");
    await branchInput.press("Enter");
    await expect(modal.getByRole("alert")).toHaveText("The server could not add the session");
    await expect(workbench.sessions()).toHaveCount(1);

    await page.unroute("**/sessions");
    await branchInput.press("Enter");
    await expect(modal).toHaveCount(0);
    await expect(workbench.sessions()).toHaveText(["main", "2"]);
  });

  test("says when the server does not send the branches", async ({ page, workbench }) => {
    await page.route("**/branches", (route) => route.abort());
    await workbench.newSessionButton().click();
    await expect(workbench.newSession().modal.getByRole("alert")).toHaveText(
      "The server did not send the branches",
    );
  });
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
  await other.addTab(MAIN, 1);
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
  await expect(workbench.sessions()).toHaveText(["main", "2", "3"]);
  await expectCurrent(workbench, 0);
  await other.renameSession(1);
  await other.sessionNameInput().fill("mine");
  await other.sessionNameInput().press("Enter");
  for (const viewer of [workbench, other]) await expect(viewer.sessions()).toHaveText(["main", "mine", "3"]);
  await (await other.openSessionMenu(1)).close.click();
  await expect(workbench.sessions()).toHaveText(["main", "3"]);
  await expectCurrent(workbench, 0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("every workspace has its own sessions", async ({ otherRepository, page, workbench }) => {
  await addSessions(workbench, 2);
  await workbench.addTab(MAIN, 1);
  await expect(workbench.tabs(MAIN)).toHaveCount(1);

  await addWorkspace(page, "second", otherRepository);
  await workbench.open("/second");
  await expect(workbench.sessions()).toHaveText(["main"]);
  await expectNewSession(workbench);

  await workbench.open();
  await expect(workbench.sessions()).toHaveText(["main", "2"]);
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
  for (let count = 2; count <= 14; count++) {
    const data = { branch: String(count) };
    expect((await page.request.post(`/api/workspaces${WORKSPACE}/sessions`, { data })).ok()).toBe(true);
  }
  await expect(workbench.sessions()).toHaveCount(14);
  await addSessions(workbench, 15);
  await expect(workbench.sessions().nth(14)).toBeInViewport(inView);
  await expect(workbench.sessions().nth(0)).not.toBeInViewport();
  await expect(workbench.newSessionButton()).toBeInViewport({ ratio: 1 });
  await expect(workbench.menuButton("Help")).toBeInViewport({ ratio: 1 });
  await page.reload();
  await expect(workbench.sessions().nth(14)).toBeInViewport(inView);
});
