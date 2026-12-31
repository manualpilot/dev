import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { git, hasSandboxes } from "../packages/server/src/test-repository.ts";
import { expect, SHELL, test, type Workbench } from "./fixtures.ts";

test.use({ hasSandboxes: true });
test.skip(!hasSandboxes(), "This computer cannot have sandboxes");

/** The icon and the view for the sandbox, and what is in that. */
function sandboxView(page: Page) {
  const panel = page.getByRole("region", { name: "Right panel" });
  const icon = page.getByRole("button", { name: "Sandbox", exact: true });
  return {
    icon,
    mark: page.locator('[data-view="sandbox"]').getByRole("img", { name: "Waiting for you" }),
    requests: panel.getByRole("list", { name: "Requests" }).getByRole("listitem"),
    rules: panel.getByRole("list", { name: "Network" }).getByRole("listitem"),
    asks: panel.getByRole("list", { name: "sandbox.json" }).getByRole("listitem"),
    variables: panel.getByRole("list", { name: "Variables" }).getByRole("listitem"),
    button: (name: string) => panel.getByRole("button", { name, exact: true }),
    toggle: (name: string) => panel.getByRole("switch", { name }),
    field: (name: string) => panel.getByRole("textbox", { name }),
    label: (name: string) => panel.getByLabel(name),
  };
}

/** Waits until the first terminal takes what is typed, and gives it the focus. */
async function focusTerminal(page: Page, workbench: Workbench) {
  await expect(page.locator(".terminal-screen.has-size")).toBeVisible();
  await workbench.focusFirstTerminal();
}

test("the user allows what a program could not connect to", async ({ page, workbench }) => {
  let visits = 0;
  const host = createServer((_, response) => {
    visits++;
    response.end("hello");
  });
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  const { port } = host.address() as AddressInfo;
  await workbench.open();
  const view = sandboxView(page);
  await expect(view.mark).toHaveCount(0);
  await focusTerminal(page, workbench);
  const visit = () => page.keyboard.type(`curl -s localhost:${port}\n`);
  await visit();
  await expect(view.mark).toBeVisible();
  await view.icon.click();
  await expect(view.requests).toHaveText([`localhost:${port}`]);
  await view.button(`Allow localhost:${port}`).click();
  await expect(view.requests).toHaveCount(0);
  await expect(view.rules).toHaveText([`localhost:${port}`]);
  await expect(view.mark).toHaveCount(0);
  await workbench.viewInput("Bottom panel", SHELL).focus();
  await page.keyboard.type("curl -s localhost:1\n");
  await expect(view.requests).toHaveText(["localhost:1"]);
  // What was decided is right below what is still to be decided.
  await expect(page.getByRole("region", { name: "Right panel" }).getByRole("heading")).toHaveText([
    "Requests",
    "Network",
    "Readable paths",
    "Variables",
  ]);
  await expect(async () => {
    await visit();
    await page.waitForTimeout(100);
    expect(visits).toBeGreaterThan(0);
  }).toPass();

  await view.toggle(`Allow localhost:${port}`).click({ force: true });
  await expect(view.toggle(`Allow localhost:${port}`)).not.toBeChecked();
  await view.button(`Forget localhost:${port}`).click();
  await expect(view.rules).toHaveCount(0);
  host.close();
});

test("the user approves what the project asks for, and adds a variable", async ({
  page,
  workbench,
  root,
  repository,
}) => {
  mkdirSync(join(root, "assets"));
  mkdirSync(join(repository, ".mp-dev"));
  const config = {
    files: { read: ["../assets"], write: ["../assets2"] },
    environment: { pass: ["TOKEN"] },
    network: { forwards: [5173] },
    setup: "echo setup-$((1 + 1))",
  };
  mkdirSync(join(root, "assets2"));
  writeFileSync(join(repository, ".mp-dev/sandbox.json"), JSON.stringify(config));
  git(repository, "add", ".");
  git(repository, "commit", "--message=Sandbox");
  await workbench.open();
  const view = sandboxView(page);
  await view.icon.click();
  await expect(view.asks).toHaveText(["Read ../assets", "Write ../assets2", "Forward 5173"]);
  await expect(view.asks.nth(1).getByRole("img", { name: /outside of the sandbox/ })).toBeVisible();
  await view.button("Approve").click();
  await expect(view.asks).toHaveCount(0);
  await expect(view.button("Revoke approval")).toBeVisible();
  await expect(view.mark).toHaveCount(0);
  await expect(workbench.terminalStatus()).toHaveAccessibleName("Succeeded");

  await expect(view.variables).toHaveText(["TOKENAdd"]);
  await view.button("Add TOKEN").click();
  await expect(view.label("Variable value")).toBeFocused();
  await page.keyboard.type("secret\n");
  await expect(view.button("Remove TOKEN")).toBeVisible();
  await workbench.icon("Right panel").click();
  await expect(page.getByRole("listitem", { name: "Port 5173" })).toBeVisible();
});

test("the sandbox can be turned off, which closes the sessions", async ({ page, workbench }) => {
  await workbench.open();
  const view = sandboxView(page);
  await expect(view.icon).toBeVisible();
  await focusTerminal(page, workbench);
  await page.keyboard.type("sleep 1000\n");
  await expect(workbench.terminalStatus()).toHaveAccessibleName("In progress");
  await workbench.openManager();
  const manager = page.getByRole("dialog", { name: "Workspaces" });
  const toggle = manager.getByRole("switch", { name: "Run sessions in a sandbox" });
  await expect(toggle).toBeChecked();
  await expect(manager.getByRole("list", { name: "Readable paths" })).toBeVisible();
  await toggle.click({ force: true });
  const question = page.getByRole("dialog", { name: "Turn off the sandbox?" });
  await expect(question.getByRole("listitem")).toHaveText(["sleep"]);
  await question.getByRole("button", { name: "Close all sessions" }).click();
  await expect(toggle).not.toBeChecked();
  await manager.getByRole("button", { name: "Close" }).click();
  await expect(view.icon).toHaveCount(0);
  await expect(workbench.sessions()).toHaveText(["main"]);
  await expect(workbench.terminalStatus()).toHaveAccessibleName("Idle");
});

test("a path that the user adds in the panel is there at once", async ({ page, workbench, root }) => {
  mkdirSync(join(root, "tools"));
  await workbench.open();
  await focusTerminal(page, workbench);
  const look = () => page.keyboard.type("ls -d /var/lib/apt\n");
  await look();
  await expect(workbench.terminalStatus()).toHaveAccessibleName("Failed");
  const view = sandboxView(page);
  await view.icon.click();
  const panel = page.getByRole("region", { name: "Right panel" });
  const paths = panel.getByRole("list", { name: "Readable paths" }).getByRole("listitem");
  await panel.getByRole("combobox", { name: "Readable path" }).fill("/var/lib/apt");
  await view.button("Add path").click();
  await expect(paths.filter({ hasText: "/var/lib/apt" })).toHaveCount(1);
  await expect(view.button("Restart sandbox")).toHaveCount(0);
  await workbench.viewInput("Bottom panel", SHELL).focus();
  await look();
  await expect(workbench.terminalStatus()).toHaveAccessibleName("Succeeded");

  await view.button("Reset").click();
  await expect(paths.filter({ hasText: "/var/lib/apt" })).toHaveCount(0);
  // Nothing can come to this place while the sandbox runs.
  await panel.getByRole("combobox", { name: "Readable path" }).fill(join(root, "tools"));
  await view.button("Add path").click();
  await expect(view.button("Restart sandbox")).toBeVisible();
});

test("a path that the user adds counts once the sandbox starts again", async ({ page, workbench, root }) => {
  mkdirSync(join(root, "tools"));
  await workbench.open();
  await focusTerminal(page, workbench);
  await page.keyboard.type("sleep 1000\n");
  await expect(workbench.terminalStatus()).toHaveAccessibleName("In progress");
  await workbench.openManager();
  const manager = page.getByRole("dialog", { name: "Workspaces" });
  const restart = manager.getByRole("button", { name: "Restart sandbox" });
  await expect(manager.getByRole("list", { name: "Readable paths" })).toBeVisible();
  await expect(restart).toHaveCount(0);
  await manager.getByRole("combobox", { name: "Readable path" }).fill(join(root, "tools"));
  await manager.getByRole("button", { name: "Add path" }).click();
  await expect(restart).toBeVisible();
  // The other button for this opens the workspace again too.
  await manager.getByRole("link", { name: "Open" }).click();
  const question = page.getByRole("dialog", { name: "Restart sandbox?" });
  await expect(question.getByRole("listitem")).toHaveText(["sleep"]);
  await question.getByRole("button", { name: "Restart sandbox" }).click();
  await expect(manager).toHaveCount(0);
  await focusTerminal(page, workbench);
  await page.keyboard.type(`ls -d ${join(root, "tools")}\n`);
  await expect(workbench.terminalStatus()).toHaveAccessibleName("Succeeded");

  await workbench.openManager();
  await manager.getByRole("button", { name: `Remove ${join(root, "tools")}` }).click();
  await restart.click();
  await expect(restart).toHaveCount(0);
  await expect(manager).toBeVisible();
});
