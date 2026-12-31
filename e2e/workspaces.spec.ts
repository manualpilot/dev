import { mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import type { Page } from "@playwright/test";
import { git, initRepository } from "../packages/server/src/test-repository.ts";
import { expect, test, WORKSPACE } from "./fixtures.ts";

let count = 0;
function uniqueName() {
  return `test-${count++}`;
}

async function addWorkspace(page: Page, directory: string) {
  const name = uniqueName();
  const response = await page.request.post("/api/workspaces", { data: { name, directory } });
  expect(response.ok()).toBe(true);
  return name;
}

/** Makes the server send this many workspaces. */
async function mockList(page: Page, length: number) {
  const list = Array.from({ length }, (_, i) => ({ name: `mock-${i + 1}`, directory: `/srv/mock-${i + 1}` }));
  await page.route("**/api/workspaces", (route) => route.fulfill({ json: list }));
}

function manager(page: Page) {
  const modal = page.getByRole("dialog", { name: "Workspaces" });
  return {
    modal,
    /** The names and directories on the left, without the button for a new one. */
    row: (name: string, directory: string) =>
      modal.getByRole("navigation").getByRole("button", { name: `${name} ${directory}`, exact: true }),
    newButton: modal.getByRole("button", { name: "New workspace" }),
    preferencesButton: modal.getByRole("button", { name: "Preferences" }),
    closeButton: modal.getByRole("button", { name: "Close" }),
    nameInput: modal.getByLabel("Name"),
    directoryInput: modal.getByRole("combobox", { name: "Directory" }),
    addButton: modal.getByRole("button", { name: "Add workspace" }),
    openLink: modal.getByRole("link", { name: "Open" }),
    heading: (name: string) => modal.getByRole("heading", { name, exact: true }),
  };
}

test.describe("the root path", () => {
  test("only shows the modal, which cannot be closed", async ({ page }) => {
    await page.goto("/");
    const { modal, newButton, closeButton } = manager(page);
    await expect(modal).toBeVisible();
    await expect(newButton).toBeFocused();
    await expect(page).toHaveTitle("mp-dev");
    await expect(page.getByRole("main")).toHaveCount(0);

    await expect(closeButton).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);
    await expect(modal).toBeVisible();
  });

  test("starts with the form when there are no workspaces", async ({ page }) => {
    await mockList(page, 0);
    await page.goto("/");
    await expect(manager(page).nameInput).toBeFocused();
  });

  test("starts with the last opened workspace", async ({ page }) => {
    await mockList(page, 3);
    await page.goto("/");
    const { heading, openLink } = manager(page);
    await expect(heading("mock-1")).toBeVisible();
    await expect(openLink).toHaveAttribute("href", "/mock-1");
  });

  test("can try again when the server does not send the workspaces", async ({ page }) => {
    await page.route("**/api/workspaces", (route) => route.abort());
    await page.goto("/");
    const { modal, heading } = manager(page);
    await expect(modal).toContainText("The server did not send the workspaces");

    await page.unroute("**/api/workspaces");
    await mockList(page, 1);
    await modal.getByRole("button", { name: "Try again" }).click();
    await expect(heading("mock-1")).toBeVisible();
  });
});

test.describe("the button for the preferences", () => {
  test("opens them on top of the modal, which stays as it is", async ({ page, workbench }) => {
    await page.goto(WORKSPACE);
    await workbench.openManager();
    const { modal, newButton, nameInput, preferencesButton } = manager(page);
    await newButton.click();
    await nameInput.fill("half");

    const preferences = workbench.preferences();
    await preferencesButton.click();
    await expect(preferences.worktreeInput).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preferences.modal).toHaveCount(0);
    await expect(preferencesButton).toBeFocused();
    await expect(nameInput).toHaveValue("half");

    await preferencesButton.click();
    await preferences.closeButton.click();
    await expect(preferences.modal).toHaveCount(0);
    await expect(modal).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
  });

  test("is there without a workspace too", async ({ page, workbench }) => {
    await page.goto("/");
    const { modal, preferencesButton } = manager(page);
    await preferencesButton.click();
    const preferences = workbench.preferences();
    await expect(preferences.worktreeInput).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preferences.modal).toHaveCount(0);
    await expect(modal).toBeVisible();
  });
});

test("a workspace can be added and opened with the keyboard", async ({ page, otherRepository }) => {
  const name = uniqueName();
  await page.goto("/");
  const { newButton, nameInput, openLink, heading } = manager(page);
  await newButton.click();
  await expect(nameInput).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press("Tab");
  await page.keyboard.type(otherRepository);
  await page.keyboard.press("Enter");

  await expect(heading(name)).toBeVisible();
  await expect(openLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`/${name}`);
  await expect(page).toHaveTitle(`${name} - mp-dev`);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(manager(page).modal).toHaveCount(0);
});

test("the form shows what is wrong with a workspace, at the field that it is about", async ({
  page,
  otherRepository,
}) => {
  const taken = await addWorkspace(page, otherRepository);
  await page.goto("/");
  const { newButton, nameInput, directoryInput, addButton } = manager(page);
  await newButton.click();

  await nameInput.fill("not valid");
  await directoryInput.fill(otherRepository);
  await addButton.click();
  await expect(nameInput).toHaveAccessibleDescription(/Use only letters, digits/);
  await expect(nameInput).toBeFocused();

  await nameInput.fill(taken);
  await addButton.click();
  await expect(nameInput).toHaveAccessibleDescription(/Another workspace has this name/);

  await nameInput.fill(uniqueName());
  await addButton.click();
  await expect(directoryInput).toHaveAccessibleDescription(
    `The workspace ${taken} already has this repository`,
  );
  await expect(directoryInput).toBeFocused();
  await directoryInput.fill(`${otherRepository}/nope`);
  await addButton.click();
  await expect(directoryInput).toHaveAccessibleDescription(/cannot find this directory/);
  await expect(directoryInput).toBeFocused();
  await expect(nameInput).not.toHaveAccessibleDescription(/Another workspace/);
});

test.describe("the field for the directory", () => {
  test("suggests directories, with the keyboard or the mouse", async ({ page, root }) => {
    const code = join(root, "code");
    const web = initRepository(join(code, "web"));
    for (const directory of ["server", "web/pages", "web/workspaces"]) {
      mkdirSync(join(code, directory), { recursive: true });
    }
    const name = uniqueName();
    await page.goto("/");
    const { modal, newButton, nameInput, directoryInput, addButton, heading } = manager(page);
    const options = page.getByRole("option");
    await newButton.click();
    await nameInput.fill(name);

    await directoryInput.fill(`${code}/`);
    await expect(options).toHaveText([`${code}/server/`, `${web}/`]);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(directoryInput).toHaveValue(`${web}/`);

    // The path goes on from there.
    await expect(options).toHaveText([`${web}/pages/`, `${web}/workspaces/`]);
    await page.keyboard.type("W");
    await expect(options).toHaveText([`${web}/workspaces/`]);
    await options.click();
    await expect(directoryInput).toHaveValue(`${web}/workspaces/`);
    await expect(directoryInput).toBeFocused();
    // There are no directories in this one.
    await expect(options).toHaveCount(0);

    await directoryInput.fill(web);
    await addButton.click();
    await expect(heading(name)).toBeVisible();
    await expect(modal.getByText(web, { exact: true }).last()).toBeVisible();
  });

  for (const how of ["Enter", "the button"]) {
    test(`can be submitted with ${how} while it suggests what is in the picked directory`, async ({
      page,
      root,
      otherRepository,
    }) => {
      mkdirSync(join(otherRepository, "src"));
      const name = uniqueName();
      await page.goto("/");
      const { modal, newButton, nameInput, directoryInput, addButton, heading } = manager(page);
      const options = page.getByRole("option");
      await newButton.click();
      await nameInput.fill(name);
      await directoryInput.fill(join(root, "oth"));
      await options.click();
      await expect(options).toHaveText([`${otherRepository}/src/`]);

      if (how === "Enter") await page.keyboard.press("Enter");
      else await addButton.click();
      await expect(heading(name)).toBeVisible();
      await expect(options).toHaveCount(0);
      await expect(modal.getByText(otherRepository, { exact: true }).last()).toBeVisible();
    });
  }

  test("takes ~ for the home directory", async ({ page, otherRepository }) => {
    const name = uniqueName();
    await page.goto("/");
    const { modal, newButton, nameInput, directoryInput, heading } = manager(page);
    await newButton.click();
    await nameInput.fill(name);
    await directoryInput.fill(`~/${relative(homedir(), otherRepository)}`);
    await directoryInput.press("Enter");
    await expect(heading(name)).toBeVisible();
    await expect(modal.getByText(otherRepository, { exact: true }).last()).toBeVisible();
  });

  test("does not hide its error behind the suggestions", async ({ page, root }) => {
    await page.goto("/");
    const { newButton, nameInput, directoryInput, addButton } = manager(page);
    const options = page.getByRole("option");
    await newButton.click();
    await nameInput.fill(uniqueName());
    await directoryInput.fill(join(root, "repo"));
    await expect(options).toHaveCount(1);
    await directoryInput.press("Enter");
    await expect(directoryInput).toHaveAccessibleDescription(/cannot find this directory/);
    await expect(options).toHaveCount(0);

    await nameInput.focus();
    await addButton.click();
    await expect(directoryInput).toBeFocused();
    await expect(options).toHaveCount(0);
  });

  test("closes the suggestions with Escape before the modal", async ({ page, root, workbench }) => {
    await page.goto(WORKSPACE);
    await workbench.openManager();
    const { modal, newButton, directoryInput } = manager(page);
    const options = page.getByRole("option");
    await newButton.click();
    await directoryInput.fill(join(root, "repo"));
    await expect(options).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(options).toHaveCount(0);
    await expect(modal).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
  });
});

test("a workspace needs a Git repository with a commit", async ({ page, root }) => {
  const directory = join(root, "new");
  mkdirSync(directory);
  const name = uniqueName();
  await page.goto("/");
  const { newButton, nameInput, directoryInput, addButton, heading } = manager(page);
  await newButton.click();
  await nameInput.fill(name);
  await directoryInput.fill(directory);
  await addButton.click();
  await expect(directoryInput).toHaveAccessibleDescription(/not the root of a Git repository/);
  await expect(directoryInput).toBeFocused();

  git(directory, "init", "--initial-branch=main");
  await addButton.click();
  await expect(directoryInput).toHaveAccessibleDescription(/no commits on its main branch/);

  git(directory, "commit", "--allow-empty", "--message=First");
  await addButton.click();
  await expect(heading(name)).toBeVisible();
});

test("a workspace that cannot be opened says why", async ({ page, root }) => {
  const directory = initRepository(join(root, "gone"));
  const name = await addWorkspace(page, directory);
  rmSync(directory, { recursive: true });
  await page.goto(`/${name}`);
  await expect(manager(page).modal.getByRole("alert")).toHaveText(
    `The server could not open the workspace at /${name}: The server cannot find this directory`,
  );
});

test("a workspace is only deleted after it is confirmed", async ({ page, otherRepository }) => {
  const name = await addWorkspace(page, otherRepository);
  await page.goto("/");
  const { modal, row } = manager(page);
  await row(name, otherRepository).click();

  // A double click ends up on the button that cancels.
  await modal.getByRole("button", { name: "Delete…" }).dblclick();
  await expect(modal.getByRole("button", { name: `Delete ${name}` })).toHaveCount(0);

  await modal.getByRole("button", { name: "Delete…" }).click();
  await modal.getByRole("button", { name: `Delete ${name}` }).click();
  await expect(row(name, otherRepository)).toHaveCount(0);
  await expect(modal.locator('nav [aria-current="true"]')).toBeFocused();
  await expect(page).toHaveURL("/");
});

test("deleting the workspace that is open goes to the root path", async ({
  page,
  otherRepository,
  workbench,
}) => {
  const name = await addWorkspace(page, otherRepository);
  await page.goto(`/${name}`);
  await workbench.openManager();
  const { modal, heading } = manager(page);
  await expect(heading(name)).toBeVisible();
  await modal.getByRole("button", { name: "Delete…" }).click();
  await modal.getByRole("button", { name: `Delete ${name}` }).click();
  await expect(page).toHaveURL("/");

  await page.goto(`/${name}`);
  await expect(modal.getByRole("alert")).toHaveText(`There is no workspace at /${name}`);
  await expect(page.getByRole("main")).toHaveCount(0);
});

test("the workspace that is open closes and opens again", async ({ context, page, workbench }) => {
  await workbench.open();
  await page.evaluate(() => Object.assign(window, { isFirst: true }));
  await workbench.openManager();
  const { modal } = manager(page);
  const newTab = context.waitForEvent("page");
  await modal.getByRole("link", { name: "Open" }).click({ modifiers: ["Control"] });
  await expect(await newTab).toHaveTitle("e2e - mp-dev");
  await expect(modal).toBeVisible();

  await modal.getByRole("link", { name: "Open" }).click();
  await expect(modal).toHaveCount(0);
  await expect(page).toHaveURL(WORKSPACE);
  await expect(workbench.sessions()).toHaveText(["main"]);
  expect(await page.evaluate(() => "isFirst" in window)).toBe(false);
});

test("a path that is not a valid name shows the modal", async ({ page }) => {
  await page.goto("/not%20valid");
  await expect(manager(page).modal.getByRole("alert")).toHaveText("There is no workspace at /not%20valid");
});

test.describe("the File menu", () => {
  test("lists the last 10 workspaces, and below a divider the item to manage them", async ({
    page,
    workbench,
  }) => {
    await mockList(page, 12);
    await page.goto(WORKSPACE);
    const menu = await workbench.openWorkspacesMenu();
    const names = Array.from({ length: 10 }, (_, i) => `mock-${i + 1}`);
    await expect(menu.getByRole("menuitem")).toHaveText([...names, "Manage Workspaces"]);
    await expect(menu.locator(":scope > *").nth(10)).toHaveClass(/Menu-divider/);
  });

  test("marks the workspace that is open, which is the last opened one", async ({
    page,
    otherRepository,
    workbench,
  }) => {
    const name = await addWorkspace(page, otherRepository);
    await page.goto(`/${name}`);
    const menu = await workbench.openWorkspacesMenu();
    await expect(menu.getByRole("menuitem", { name, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(menu.locator("[aria-current]")).toHaveCount(1);
  });

  test("has workspaces that were added in another window", async ({ page, otherRepository, workbench }) => {
    await page.goto(WORKSPACE);
    await expect(page.getByRole("main")).toBeVisible();
    const name = await addWorkspace(page, otherRepository);
    const menu = await workbench.openWorkspacesMenu();
    await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
  });

  test("goes to a workspace in the same tab, or in a new one with Ctrl", async ({
    context,
    page,
    otherRepository,
    workbench,
  }) => {
    const name = await addWorkspace(page, otherRepository);
    await page.goto(WORKSPACE);
    let menu = await workbench.openWorkspacesMenu();
    const newTab = context.waitForEvent("page");
    await menu.getByRole("menuitem", { name, exact: true }).click({ modifiers: ["Control"] });
    await expect(await newTab).toHaveTitle(`${name} - mp-dev`);
    await expect(page).toHaveURL(WORKSPACE);
    await expect(page.getByRole("menu")).toHaveCount(0);

    menu = await workbench.openWorkspacesMenu();
    await menu.getByRole("menuitem", { name, exact: true }).click();
    await expect(page).toHaveURL(`/${name}`);
    await expect(page).toHaveTitle(`${name} - mp-dev`);
    expect(context.pages()).toHaveLength(2);

    await page.goBack();
    await expect(page).toHaveTitle("e2e - mp-dev");
  });

  test("closes the workspace, whose sessions stay as they are", async ({ page, workbench }) => {
    await workbench.open();
    await workbench.addSession("other");
    await workbench.menuButton("File").click();
    await workbench.menuItems("File").filter({ hasText: "Close Workspace" }).click();
    await expect(page).toHaveURL("/");
    const { modal, heading, closeButton } = manager(page);
    await expect(heading("e2e")).toBeVisible();
    await expect(closeButton).toHaveCount(0);
    await modal.getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(WORKSPACE);
    await expect(workbench.sessions()).toHaveText(["main", "other"]);
  });

  test("opens the modal, which can be closed", async ({ page, workbench }) => {
    await page.goto(WORKSPACE);
    await workbench.openManager();
    const { modal, heading, closeButton } = manager(page);
    await expect(heading("e2e")).toBeVisible();
    await expect(closeButton).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);

    await workbench.openManager();
    await closeButton.click();
    await expect(modal).toHaveCount(0);
  });
});
