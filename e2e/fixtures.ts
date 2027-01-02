import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { test as base, expect, type Locator, type Page, type WebSocketRoute } from "@playwright/test";
import {
  createTemporaryDirectory,
  initRepository,
  turnSandboxesOff,
} from "../packages/server/src/test-repository.ts";

export { expect };

/** The path of a workspace that is always there, for tests that need one but do not care which. */
export const WORKSPACE = "/e2e";

/** The password of the server. Every test is logged in from the start, unless it has another `storageState`. */
export const PASSWORD = "correct horse";

type SidePanelName = "Left panel" | "Right panel";
type PanelName = SidePanelName | "Bottom panel";
/** The parts of the page that have tabs. */
type TabArea = "Main section" | "Bottom panel";
type Side = "left" | "right";
type Edge = "top" | "bottom" | Side;
type MenuName = "File" | "Help";

/** The title of the view that a side panel has at first. */
export function sideViewTitle(name: SidePanelName) {
  return name === "Left panel" ? "Worktree" : "Port Forwarding";
}

/** What a new terminal has in the title of its tab, which is the name of its shell. */
export const SHELL = "bash";

/** The title of one of the tabs that `addTab` opens. */
export function tabTitle(area: TabArea, view: number) {
  return area === "Main section" ? `file-${view}` : `Terminal ${view}`;
}

/** Finds and drives the panels of the application frame (packages/web/src/layout/Workbench.tsx). */
export class Workbench {
  constructor(readonly page: Page) {}

  /** Goes to the page of a workspace and waits for the frame, which only shows once it has the layout. */
  async open(path = WORKSPACE) {
    await this.page.goto(path);
    await expect(this.page.getByRole("main")).toBeVisible();
  }

  panel(name: PanelName) {
    return this.page.getByRole("region", { name });
  }

  /** The fixed bar on an edge of the page. */
  bar(edge: Edge) {
    if (edge === "top") return this.page.getByRole("banner");
    if (edge === "bottom") return this.page.getByRole("contentinfo");
    return this.page.locator(`.edge-bar[data-side="${edge}"]`);
  }

  /** The name of a menu in the top bar, which opens it. */
  menuButton(name: MenuName) {
    return this.bar("top").getByRole("menuitem", { name });
  }

  /** The items of a menu in the top bar while it is open. */
  menuItems(name: MenuName) {
    return this.page.getByRole("menu", { name }).getByRole("menuitem");
  }

  /** Opens the list of workspaces in the File menu, and returns it. */
  async openWorkspacesMenu() {
    await this.menuButton("File").click();
    await this.menuItems("File")
      .filter({ hasText: /^Workspaces$/ })
      .hover();
    const menu = this.page.getByRole("menu", { name: "Workspaces" });
    await expect(menu).toBeVisible();
    return menu;
  }

  /** Opens the modal to manage workspaces. */
  async openManager() {
    const menu = await this.openWorkspacesMenu();
    await menu.getByRole("menuitem", { name: "Manage Workspaces" }).click();
  }

  /** The tab for one of the main section's views, counting from 1. */
  mainTab(view: number) {
    return this.page.getByRole("main").getByRole("tab", { name: tabTitle("Main section", view) });
  }

  /** The tab for one of the bottom panel's views, counting from 1. */
  bottomTab(view: number) {
    return this.panel("Bottom panel").getByRole("tab", { name: tabTitle("Bottom panel", view) });
  }

  /** The open tabs, from left to right. */
  tabs(area: TabArea) {
    return this.area(area).getByRole("tab");
  }

  /** The button on a tab that closes it, for one of the area's views, counting from 1. */
  closeTabButton(area: TabArea, view: number) {
    return this.area(area).getByRole("button", { name: `Close ${tabTitle(area, view)}` });
  }

  /** What the area shows below its tabs. */
  view(area: TabArea) {
    return this.area(area).locator(".view-tabs-body");
  }

  /** What takes the input in the terminal or the editor that the area shows, by the title of its tab. */
  viewInput(area: TabArea, title: string) {
    return this.view(area).getByRole("textbox", { name: title, exact: true });
  }

  /** The terminal or the editor that the area shows, by the title of its tab. */
  viewContent(area: TabArea, title: string) {
    const input = this.page.getByRole("textbox", { name: title, exact: true });
    // The field of an editor has no size while there is no text.
    return this.view(area).locator(".terminal-view, .monaco-editor").filter({ has: input });
  }

  /** What the bar above a file or a buffer has: its path or name, and its type with the list to pick another from. */
  textBar(area: TabArea) {
    const bar = this.view(area).locator(".text-page-bar");
    const typeButton = bar.locator('[aria-label^="File type: "]');
    const typeOptions = this.page.getByRole("listbox", { name: "File type" }).getByRole("option");
    return {
      bar,
      label: bar.locator("[title]"),
      previewButton: bar.getByRole("button", { name: "Preview" }),
      typeButton,
      typeOptions,
      searchInput: this.page.locator(".mantine-Combobox-dropdown input"),
      /** Picks a type by its whole name. */
      pickType: async (name: string) => {
        await typeButton.click();
        await typeOptions.getByText(name, { exact: true }).click();
        await expect(typeButton).toHaveText(name);
      },
    };
  }

  newTabButton(area: TabArea) {
    return this.area(area).getByRole("button", { name: "New tab" });
  }

  /** What a new tab in the main section can have, while the menu for that is open. */
  newTabItems() {
    return this.page.getByRole("menu", { name: "New tab" }).getByRole("menuitem");
  }

  /** The items of the context menu of the button for a new tab and the room next to it, while it is open. */
  tabSpaceItems() {
    return this.page.getByRole("menu", { name: "Tabs", exact: true }).getByRole("menuitem");
  }

  /** The room to the right of the button for a new tab. */
  tabSpace(area: TabArea) {
    return this.area(area).locator(".view-tabs-rest");
  }

  /** The field that a tab has in place of its name while it is renamed. */
  tabNameInput(area: TabArea) {
    return this.area(area).getByRole("textbox", { name: "Tab name" });
  }

  /** Opens the context menu of the tab in a place in the row, counting from 0, and returns its items. */
  async openTabMenu(area: TabArea, index: number) {
    const tab = this.tabs(area).nth(index);
    const name = `Tab ${await tab.innerText()}`;
    await tab.click({ button: "right" });
    // By its name, as the menu of another tab can still be fading out.
    const items = this.page.getByRole("menu", { name, exact: true }).getByRole("menuitem");
    await expect(items).toHaveText(["Rename", "Close", "Close All", "Close Others"]);
    return { rename: items.nth(0), close: items.nth(1), closeAll: items.nth(2), closeOthers: items.nth(3) };
  }

  /** The circles on the tabs with files that are not saved. */
  unsavedMarks(area: TabArea) {
    return this.area(area).getByRole("img", { name: "Not saved" });
  }

  /** The circle on the tab of a terminal, or on its icon in a side panel, by the id of its view. */
  terminalStatus(id = "terminal-1") {
    const name = /^(Idle|In progress|Waiting for you|Succeeded|Failed)$/;
    return this.page.locator(`[data-view="${id}"]`).getByRole("img", { name });
  }

  /** The modal that asks whether to close a tab, by the title of that. */
  closeTabModal(title: string) {
    return this.page.getByRole("dialog", { name: `Close ${title}?` });
  }

  /** The modal that asks where to save a buffer, and what is in it. */
  saveBuffer() {
    const modal = this.page.getByRole("dialog", { name: /^Save / });
    return {
      modal,
      pathInput: modal.getByRole("combobox", { name: "Path" }),
      /** The directories that go with what is typed. */
      pathOptions: this.page.getByRole("listbox", { name: "Path" }).getByRole("option"),
      cancelButton: modal.getByRole("button", { name: "Cancel" }),
      saveButton: modal.getByRole("button", { name: "Save" }),
    };
  }

  /** Opens a new buffer in the main section, waits until it shows, and returns its name. */
  async addBuffer() {
    await this.newTabButton("Main section").click();
    await this.newTabItems().filter({ hasText: "Buffer" }).click();
    await expect(this.view("Main section").getByRole("textbox", { name: /^Buffer_/ })).toBeFocused();
    return this.tabs("Main section").last().innerText();
  }

  /** Opens a new file with this name in the main section, from a buffer, and waits until it shows. */
  async addFile(name: string) {
    await this.addBuffer();
    await this.page.keyboard.press("Control+s");
    const { modal, pathInput } = this.saveBuffer();
    await pathInput.fill(name);
    await pathInput.press("Enter");
    await expect(this.viewInput("Main section", name)).toBeFocused();
    await expect(modal).toHaveCount(0);
  }

  /** Waits until the terminal that a new session has shows its shell, and gives it the focus. */
  async focusFirstTerminal() {
    await expect(this.tabs("Bottom panel")).toHaveText([SHELL]);
    await this.viewInput("Bottom panel", SHELL).focus();
  }

  /** Opens a new terminal in the bottom panel, and waits until it shows its shell. */
  async addTerminal() {
    const count = await this.tabs("Bottom panel").count();
    await this.newTabButton("Bottom panel").click();
    await expect(this.tabs("Bottom panel").nth(count)).toHaveText(SHELL);
    await expect(this.viewInput("Bottom panel", SHELL)).toBeFocused();
  }

  /** Renames the tab in a place in the row, counting from 0. */
  async renameTab(area: TabArea, index: number, name: string) {
    await this.tabs(area).nth(index).dblclick();
    await this.tabNameInput(area).fill(name);
    await this.page.keyboard.press("Enter");
    await expect(this.tabNameInput(area)).toHaveCount(0);
  }

  /**
   * Opens a new tab and waits until it shows. In the main section it is for a new file with a number in its name. A
   * terminal gets one too, as it would have the same name as the others otherwise.
   */
  async addTab(area: TabArea, view: number) {
    const title = tabTitle(area, view);
    if (area === "Main section") return this.addFile(title);
    // A new session has the first one already.
    if (view !== 1 || (await this.tabs(area).count()) !== 1) await this.addTerminal();
    await this.renameTab(area, (await this.tabs(area).count()) - 1, title);
    await expect(this.viewInput(area, title)).toBeFocused();
  }

  /** The ids of the views that have a tab, from left to right. */
  async viewIds(area: TabArea) {
    return this.tabs(area).evaluateAll((tabs) =>
      tabs.map((tab) => tab.closest("[data-view]")?.getAttribute("data-view")),
    );
  }

  /** Opens three tabs in each area, and selects the first one. This is for a new session. */
  async openTabs() {
    for (const area of ["Main section", "Bottom panel"] as const) {
      for (const view of [1, 2, 3]) await this.addTab(area, view);
      await this.tabs(area).first().click();
    }
  }

  /** The buttons in the top bar that switch to a session, from left to right. */
  sessions() {
    return this.bar("top").getByRole("group", { name: "Sessions" }).getByRole("button");
  }

  /** The counts on the sessions of the windows that have them open, from left to right. One without has "". */
  async sessionCounts() {
    return this.sessions().evaluateAll((buttons) =>
      buttons.map((button) => button.parentElement?.querySelector(".session-indicator")?.textContent ?? ""),
    );
  }

  newSessionButton() {
    return this.bar("top").getByRole("button", { name: "New session" });
  }

  /** The modal to add a session, and what is in it. */
  newSession() {
    const modal = this.page.getByRole("dialog", { name: "New session" });
    return {
      modal,
      /** For the name of a new branch, or one of the existing ones. */
      branchInput: modal.getByRole("combobox", { name: "Branch" }),
      /** The existing branches that go with what is typed, while the list is open. */
      branchOptions: this.page.getByRole("listbox", { name: "Branch" }).getByRole("option"),
      worktreeInput: modal.getByRole("combobox", { name: "Worktree path" }),
      addButton: modal.getByRole("button", { name: "Add session" }),
    };
  }

  /** Adds a session for a new branch, and waits until it shows. */
  async addSession(branch: string) {
    const count = await this.sessions().count();
    await this.newSessionButton().click();
    const { modal, branchInput } = this.newSession();
    await branchInput.fill(branch);
    await branchInput.press("Enter");
    await expect(this.sessions()).toHaveCount(count + 1);
    await expect(modal).toHaveCount(0);
  }

  /** Opens the modal with the preferences. */
  async openPreferences() {
    await this.menuButton("File").click();
    await this.menuItems("File").filter({ hasText: "Preferences" }).click();
    return this.preferences();
  }

  /** The modal with the preferences, and what is in it. */
  preferences() {
    const modal = this.page.getByRole("dialog", { name: "Preferences" });
    const section = (name: string) => modal.getByRole("region", { name, exact: true });
    return {
      modal,
      searchInput: modal.getByRole("textbox", { name: "Search" }),
      /** The part of the list with the settings in a category. */
      section,
      /** The names of the settings that the list has. */
      labels: modal.locator(".preferences-label").filter({ visible: true }),
      categories: modal.getByRole("navigation", { name: "Categories" }).getByRole("button"),
      worktreeInput: modal.getByRole("combobox", { name: "Default Worktree Path" }),
      cursorStyleInput: modal.getByRole("combobox", { name: "Cursor Style", exact: true }),
      unfocusedCursorStyleInput: modal.getByRole("combobox", { name: "Unfocused Cursor Style" }),
      cursorBlinkSwitch: modal.getByRole("switch", { name: "Blinking Cursor" }),
      copyOnSelectSwitch: modal.getByRole("switch", { name: "Copy on Select" }),
      interfaceFontInput: section("Interface").getByRole("combobox", { name: "Font", exact: true }),
      editorFontInput: section("Editor").getByRole("combobox", { name: "Font", exact: true }),
      terminalFontInput: section("Terminal").getByRole("combobox", { name: "Font", exact: true }),
      /** The size and the weight of the font in a category. */
      fontSizeInput: (category: string) => section(category).getByRole("textbox", { name: "Font Size" }),
      fontWeightInput: (category: string) =>
        section(category).getByRole("radiogroup", { name: "Font Weight" }),
      fontSizeSlider: (category: string) => section(category).getByRole("slider", { name: "Font Size" }),
      /** What shows the settings in a category. */
      preview: (category: string) => section(category).locator(".preferences-preview"),
      resetButton: modal.getByRole("button", { name: /^Reset / }),
      whitespaceInput: modal.getByRole("combobox", { name: "Render Whitespace" }),
      wordWrapInput: modal.getByRole("combobox", { name: "Word Wrap", exact: true }),
      wordWrapLimitInput: modal.getByRole("textbox", { name: "Word Wrap Limit" }),
      saveButton: section("Git").getByRole("button", { name: "Save" }),
      toolchainInput: modal.getByRole("combobox", { name: "Toolchain Path" }),
      closeButton: modal.getByRole("button", { name: "Close" }),
    };
  }

  /** Opens the context menu of the session in a place in the bar, counting from 0, and returns its items. */
  async openSessionMenu(index: number) {
    const session = this.sessions().nth(index);
    const name = `Session ${await session.innerText()}`;
    await session.click({ button: "right" });
    // By its name, as the menu of another session can still be fading out.
    const items = this.page.getByRole("menu", { name, exact: true }).getByRole("menuitem");
    await expect(items).toHaveText(["Rename", "Close"]);
    return { rename: items.nth(0), close: items.nth(1) };
  }

  /** Starts to rename the session in a place in the bar, counting from 0, with its context menu. */
  async renameSession(index: number) {
    const { rename } = await this.openSessionMenu(index);
    await rename.click();
    await expect(this.sessionNameInput()).toBeFocused();
  }

  /** The field that a session has in place of its button while it is renamed. */
  sessionNameInput() {
    return this.bar("top").getByRole("textbox", { name: "Session name" });
  }

  /**
   * Presses the mouse on a tab and moves it to the middle of another one, or as far past that as given in
   * pixels. The caller releases it. Both tabs are positions in the row, counting from 0.
   */
  async dragTab(area: TabArea, from: number, to: number, past = 0) {
    await this.settle();
    const start = await this.tabs(area).nth(from).boundingBox();
    const end = await this.tabs(area).nth(to).boundingBox();
    if (!start || !end) throw new Error("the tabs are not visible");
    await this.page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await this.page.mouse.down();
    await this.page.mouse.move(end.x + end.width / 2 + past, end.y + end.height / 2, { steps: 5 });
  }

  /**
   * Presses the mouse on a tab and moves it to the middle of a tab in the other area, or as far below that
   * as given in pixels. The caller releases it. Both tabs are positions in their row, counting from 0.
   */
  async dragTabOver(from: TabArea, fromIndex: number, toIndex: number, below = 0) {
    const to = from === "Main section" ? "Bottom panel" : "Main section";
    await this.settle();
    const start = await this.tabs(from).nth(fromIndex).boundingBox();
    const end = await this.tabs(to).nth(toIndex).boundingBox();
    if (!start || !end) throw new Error("the tabs are not visible");
    await this.page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await this.page.mouse.down();
    await this.page.mouse.move(end.x + end.width / 2, end.y + end.height / 2 + below, { steps: 5 });
  }

  /**
   * Presses the mouse on a tab and moves it to the middle of an icon in the bar on a side, or as far from that as given
   * in pixels. The caller releases it. Both are positions in their row or bar, counting from 0.
   */
  async dragTabToIcon(from: [TabArea, number], to: [Side, number], offset = { x: 0, y: 0 }) {
    await this.dragBetween(this.tabs(from[0]).nth(from[1]), this.icons(to[0]).nth(to[1]), offset);
  }

  /** The other way around. */
  async dragIconToTab(from: [Side, number], to: [TabArea, number], offset = { x: 0, y: 0 }) {
    await this.dragBetween(this.icons(from[0]).nth(from[1]), this.tabs(to[0]).nth(to[1]), offset);
  }

  private async dragBetween(from: Locator, to: Locator, offset: { x: number; y: number }) {
    await this.settle();
    const start = await from.boundingBox();
    const end = await to.boundingBox();
    if (!start || !end) throw new Error("the tab or the icon is not visible");
    await this.page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await this.page.mouse.down();
    await this.page.mouse.move(end.x + end.width / 2 + offset.x, end.y + end.height / 2 + offset.y, {
      steps: 5,
    });
  }

  /** Drags a tab of an area to a point on the page where there is no list. The tab is a position, counting from 0. */
  async hoverTab(area: TabArea, index: number, x: number, y: number) {
    await this.settle();
    const box = await this.tabs(area).nth(index).boundingBox();
    if (!box) throw new Error("the tab is not visible");
    await this.page.mouse.move(box.x + 20, box.y + 10);
    await this.page.mouse.down();
    await this.page.mouse.move(x + 20, y + 10, { steps: 5 });
    await this.page.mouse.up();
  }

  /** A hovering tab that shows, by its title, and what is in it. */
  hovering(title: string) {
    const window = this.page
      .locator(".hovering-tab")
      .and(this.page.getByRole("region", { name: title, exact: true }));
    return {
      window,
      title: window.locator(".hovering-tab-title"),
      /** From left to right. */
      buttons: window.locator(".hovering-tab-header").getByRole("button"),
      popOutButton: window.getByRole("button", { name: "Pop out" }),
      maximizeButton: window.getByRole("button", { name: "Maximize" }),
      restoreButton: window.getByRole("button", { name: "Restore" }),
      minimizeButton: window.getByRole("button", { name: "Minimize" }),
      closeButton: window.getByRole("button", { name: `Close ${title}` }),
      edge: (name: string) => window.locator(`[data-edge="${name}"]`),
      input: window.getByRole("textbox", { name: title, exact: true }),
    };
  }

  /** The names of the hovering tabs in the bottom bar, from left to right. */
  hoveringItems() {
    return this.bar("bottom").getByRole("toolbar", { name: "Hovering tabs" }).getByRole("button");
  }

  /** What is between the bars on the edges of the page, which is all that hovering tabs can cover. */
  async room() {
    const box = await this.page.locator(".workbench-content").boundingBox();
    if (!box) throw new Error("the page does not show");
    return box;
  }

  /** The names of the icons in the bar on a side, from top to bottom. */
  async iconNames(side: Side) {
    return this.icons(side).evaluateAll((icons) => icons.map((icon) => icon.ariaLabel));
  }

  /** Opens the context menu of the icon that a tab has in the bar on a side, and returns its items. */
  async openIconMenu(side: Side, index: number) {
    const icon = this.icons(side).nth(index);
    const name = `Tab ${(await icon.getAttribute("aria-label"))?.replace(/ \(\w+\)$/, "")}`;
    await icon.click({ button: "right" });
    const items = this.page.getByRole("menu", { name, exact: true }).getByRole("menuitem");
    await expect(items).toHaveText(["Rename", "Close"]);
    return { rename: items.nth(0), close: items.nth(1) };
  }

  /** The field for the name of a tab that is an icon, which is next to that. */
  iconNameInput() {
    return this.page.getByRole("textbox", { name: "Tab name" });
  }

  /** What takes the input in the terminal or the editor that a side panel shows, by its title. */
  sideInput(name: SidePanelName, title: string) {
    return this.panel(name).getByRole("textbox", { name: title, exact: true });
  }

  /** Waits for tabs and icons that still slide after a drop, which are not where they are going to be. */
  private async settle() {
    await this.page.evaluate(async () => {
      const items = [...document.querySelectorAll("[data-view]")];
      await Promise.allSettled(items.flatMap((item) => item.getAnimations().map(({ finished }) => finished)));
    });
  }

  area(area: TabArea) {
    return area === "Main section" ? this.page.getByRole("main") : this.panel(area);
  }

  /** The icon for the view that a side panel has at first, in whichever bar it is. */
  icon(name: SidePanelName) {
    return this.page.getByRole("button", { name: sideViewTitle(name), exact: true });
  }

  /** The icons in the bar on a side, from top to bottom. */
  icons(side: Side) {
    return this.bar(side).getByRole("button");
  }

  /**
   * Presses the mouse on an icon and moves it to the middle of another one, or as far from that as given in
   * pixels. The caller releases it. Both icons are positions in their bar, counting from 0.
   */
  async dragIcon(from: [Side, number], to: [Side, number], offset = { x: 0, y: 0 }) {
    await this.settle();
    const start = await this.icons(from[0]).nth(from[1]).boundingBox();
    const end = await this.icons(to[0]).nth(to[1]).boundingBox();
    if (!start || !end) throw new Error("the icons are not visible");
    await this.page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await this.page.mouse.down();
    await this.page.mouse.move(end.x + end.width / 2 + offset.x, end.y + end.height / 2 + offset.y, {
      steps: 5,
    });
  }

  /**
   * Drags the first icon of the other side panel to the top of the bar of this one, which then has both, and shows the
   * view that came with it.
   */
  async bringOtherIcon(name: SidePanelName) {
    const [side, other] = name === "Left panel" ? (["left", "right"] as const) : (["right", "left"] as const);
    const count = await this.icons(side).count();
    await this.dragIcon([other, 0], [side, 0]);
    await this.page.mouse.up();
    await expect(this.icons(side)).toHaveCount(count + 1);
  }

  /** Opens the right panel, which is closed in a new session. */
  async openRightPanel() {
    await this.icon("Right panel").click();
    await expect(this.panel("Right panel")).toBeVisible();
  }

  /** The button that closes the panel. For a side panel, that is the icon of the view that it has at first. */
  closeButton(name: PanelName) {
    if (name !== "Bottom panel") return this.icon(name);
    return this.panel(name).getByRole("button", { name: "Close bottom panel" });
  }

  /** The button that opens the panel. For a side panel, that is the icon of the view that it has at first. */
  openButton(name: PanelName) {
    if (name !== "Bottom panel") return this.icon(name);
    return this.page.getByRole("main").getByRole("button", { name: "Open bottom panel" });
  }

  handle(name: PanelName) {
    return this.page.getByRole("separator", { name: `Resize ${name.toLowerCase()}` });
  }

  /** The panel's size along the axis it resizes on, in whole pixels. */
  async size(name: PanelName) {
    const box = await this.panel(name).boundingBox();
    if (!box) throw new Error(`${name} is not visible`);
    return Math.round(name === "Bottom panel" ? box.height : box.width);
  }

  /** Drags the panel's edge by a number of pixels: positive is right or down. */
  async drag(name: PanelName, distance: number) {
    const box = await this.handle(name).boundingBox();
    if (!box) throw new Error(`the edge of ${name} is not visible`);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const [toX, toY] = name === "Bottom panel" ? [x, y + distance] : [x + distance, y];
    await this.page.mouse.move(x, y);
    await this.page.mouse.down();
    await this.page.mouse.move(toX, toY, { steps: 5 });
    await this.page.mouse.up();
  }
}

/** Stands between the page and the server, to cut the connection. Has to be there before the page opens. */
export async function controlConnection(page: Page) {
  let down = false;
  const open = new Set<WebSocketRoute>();
  const cut = () => {
    for (const socket of open) socket.close();
    open.clear();
  };
  await page.routeWebSocket(/\/api\/documents/, (socket) => {
    if (down) return void socket.close();
    socket.connectToServer();
    open.add(socket);
  });
  return {
    /** Cuts the connection once. The page can connect again right away. */
    interrupt: cut,
    lose() {
      down = true;
      cut();
    },
    restore() {
      down = false;
    },
  };
}

/** Lets the answers from a path start, but never end. Has to be there before the page opens. */
export async function holdAnswers(page: Page, path: string) {
  await page.addInitScript((path) => {
    const { fetch } = window;
    const fetchAndHold = async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await fetch(input, init);
      if (!response.url.endsWith(path)) return response;
      const signal = init?.signal;
      const body = new ReadableStream({
        start: (controller) => signal?.addEventListener("abort", () => controller.error(signal.reason)),
      });
      return new Response(body, response);
    };
    Object.assign(window, { fetch: fetchAndHold });
  }, path);
}

interface TestServer {
  url: string;
  /** That of a login. */
  cookie: { name: string; value: string };
}

/** Puts icons in the layout, as another browser would. */
export async function placeIcons(
  { url, cookie }: TestServer,
  places: Record<string, { side: string; position: number }>,
) {
  const address = new URL("/api/documents", url);
  address.protocol = "ws:";
  const headers = { cookie: `${cookie.name}=${cookie.value}` };
  class LoggedInWebSocket extends WebSocket {
    constructor(address: string) {
      super(address, { headers } as never);
    }
  }
  const provider = new HocuspocusProvider({
    url: address.href,
    name: "layout",
    WebSocketPolyfill: LoggedInWebSocket,
  });
  const icons = provider.document.getMap("icons");
  for (const [id, place] of Object.entries(places)) icons.set(id, place);
  await expect.poll(() => provider.isSynced && !provider.hasUnsyncedChanges).toBe(true);
  provider.destroy();
}

interface Fixtures {
  /**
   * The name of the file that starts the shell, which is bash in any case. If it is also called that, the shell has the
   * hooks that tell how a command went.
   */
  shellName: string;
  /** How long nobody has to change a file until it is saved, in milliseconds. */
  saveDelay: number;
  /**
   * Whether the bars have the icons for the search and the data sources. Tests about icons go without, as each bar has
   * only one then and they can do the same on both sides.
   */
  hasAllIcons: boolean;
  /**
   * Whether the workspaces have sandboxes, as they usually do. Most tests are about something else, and go without, so
   * that they also run where there can be none.
   */
  hasSandboxes: boolean;
  /** Whether the server finds the Rust of this computer, if there is one. */
  hasRust: boolean;
  /** A directory for the files of the test, which is deleted after it. */
  root: string;
  /** The Git repository of the workspace that is always there. */
  repository: string;
  /** One that is in no workspace yet, as two cannot have the same. */
  otherRepository: string;
  server: TestServer;
  workbench: Workbench;
  failOnPageErrors: undefined;
}

/**
 * Starts the server on a free port, with a database that only has the password, and returns its address. Its errors go
 * to a file, as some tests cause them on purpose, and they would show between the results.
 */
async function startServer(
  databasePath: string,
  configHome: string,
  logPath: string,
  {
    shell,
    saveDelay,
    hasSandboxes,
    variables,
  }: { shell: string; saveDelay: number; hasSandboxes: boolean; variables: Record<string, string> },
) {
  const log = openSync(logPath, "w");
  const server = spawn("dist/mp-dev", {
    env: {
      ...process.env,
      DATABASE_PATH: databasePath,
      NODE_ENV: "production",
      PORT: "0",
      SAVE_DELAY: String(saveDelay),
      XDG_CONFIG_HOME: configHome,
      SHELL: shell,
      PS1: "$ ",
      ...variables,
    },
    stdio: ["ignore", "pipe", log],
  });
  closeSync(log);
  const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()));
  const url = await new Promise<string>((resolve, reject) => {
    server.once("error", reject);
    server.once("exit", (code) =>
      reject(new Error(`the server stopped with code ${code}\n${readFileSync(logPath, "utf8")}`)),
    );
    let output = "";
    server.stdout?.on("data", (data) => {
      output += data;
      const address = /Listening on (\S+)/.exec(output)?.[1];
      if (address) resolve(address);
    });
  });
  // By hand, as the command to set it only takes what is typed in a terminal.
  const db = new Database(databasePath);
  db.query("INSERT INTO password (id, hash) VALUES (1, ?)").run(await Bun.password.hash(PASSWORD));
  if (!hasSandboxes) turnSandboxesOff(db);
  db.close();
  const stop = async () => {
    server.kill();
    await exited;
  };
  return { url, stop };
}

export const test = base.extend<Fixtures>({
  shellName: ["shell", { option: true }],
  saveDelay: [500, { option: true }],
  hasAllIcons: [true, { option: true }],
  hasSandboxes: [false, { option: true }],
  hasRust: [true, { option: true }],

  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs it.
  root: async ({}, use) => {
    const root = createTemporaryDirectory();
    await use(root);
    rmSync(root, { recursive: true });
  },

  repository: async ({ root }, use) => use(initRepository(join(root, "repository"))),
  otherRepository: async ({ root }, use) => use(initRepository(join(root, "other"))),

  // Every test has a server of its own, as all browsers that use the same one have the same layout.
  server: async (
    { root, repository, shellName, saveDelay, hasAllIcons, hasSandboxes, hasRust },
    use,
    testInfo,
  ) => {
    // The profile of the user that runs the tests could do anything. So could that of the system, which some builds of
    // bash load even with another file, unless they load none at all.
    const shell = join(root, shellName);
    const options = shellName === "bash" ? '--rcfile "$ENV"' : "--norc";
    writeFileSync(shell, `#!/bin/sh\nexec bash --noprofile ${options}\n`, { mode: 0o755 });
    const logPath = join(root, "server.log");
    const server = await startServer(join(root, "test.sqlite"), join(root, "config"), logPath, {
      // A sandbox has nothing of the directory of the test, and no profile either.
      shell: hasSandboxes ? "/bin/bash" : shell,
      saveDelay,
      hasSandboxes,
      // It looks in both of these.
      variables: hasRust ? {} : { PATH: "/usr/bin:/bin", HOME: root },
    });
    try {
      const login = await fetch(new URL("/api/login", server.url), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: PASSWORD }),
      });
      const [, name = "", value = ""] = /^([^=]+)=([^;]+)/.exec(login.headers.get("set-cookie") ?? "") ?? [];
      const response = await fetch(new URL("/api/workspaces", server.url), {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `${name}=${value}` },
        body: JSON.stringify({ name: WORKSPACE.slice(1), directory: repository }),
      });
      if (!response.ok) throw new Error(`could not add the workspace: ${await response.text()}`);
      const testServer = { url: server.url, cookie: { name, value } };
      // On no side, it is in neither bar.
      const hidden = { side: "none", position: 0 };
      if (!hasAllIcons) await placeIcons(testServer, { search: hidden, "data-sources": hidden });
      await use(testServer);
    } finally {
      await server.stop();
      const body = Bun.stripANSI(readFileSync(logPath, "utf8"));
      if (body) await testInfo.attach("server log", { body, contentType: "text/plain" });
    }
  },

  baseURL: async ({ server }, use) => use(server.url),
  storageState: async ({ server }, use) => {
    const cookie = { ...server.cookie, domain: "localhost", path: "/", expires: -1 };
    await use({
      cookies: [{ ...cookie, httpOnly: true, secure: true, sameSite: "Lax" }],
      origins: [],
    });
  },

  workbench: async ({ page }, use) => use(new Workbench(page)),

  // Runs for every test: an uncaught exception or a console.error in the page fails it.
  failOnPageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
      page.on("console", (message) => {
        // Chromium logs failed requests itself; tests that fail them on purpose assert on the UI.
        if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
          errors.push(message.text());
        }
      });
      await use(undefined);
      expect(errors, "errors in the page").toEqual([]);
    },
    { auto: true },
  ],
});
