import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "./fixtures.ts";

function listen(port = 0, host?: string) {
  return new Promise<Server>((resolve) => {
    const server = createServer((_, response) => response.end("hello from the session"));
    server.listen({ port, host }, () => resolve(server));
  });
}

function close(server: Server) {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(resolve));
}

const portOf = (server: Server) => (server.address() as AddressInfo).port;

test("a port can be forwarded, disabled, enabled and removed", async ({ page, workbench }) => {
  const local = await listen();
  const free = await listen();
  const [localPort, publicPort] = [portOf(local), portOf(free)];
  await close(free);
  await workbench.open();
  await workbench.openRightPanel();
  const panel = workbench.panel("Right panel");
  await panel.getByLabel("Local port").fill(String(localPort));
  await panel.getByLabel("Remote port").fill(String(publicPort));
  await page.keyboard.press("Enter");

  const item = panel.getByRole("listitem", { name: `Port ${localPort}` });
  const link = item.getByRole("link", { name: String(publicPort), exact: true });
  const icon = item.getByRole("link", { name: `Open port ${localPort}` });
  await expect(link).toHaveAttribute("href", `http://localhost:${publicPort}`);
  await expect(item.getByRole("img", { name: "Up" })).toBeVisible();
  await expect(panel.getByLabel("Local port")).toHaveValue("");
  const opened = page.waitForEvent("popup");
  await link.click();
  await expect((await opened).locator("body")).toHaveText("hello from the session");
  const openedByIcon = page.waitForEvent("popup");
  await icon.click();
  await expect((await openedByIcon).locator("body")).toHaveText("hello from the session");
  expect((await fetch(`http://localhost:${publicPort}`)).status).toBe(401);

  await close(local);
  await expect(item.getByRole("img", { name: "Down" })).toBeVisible();

  const toggle = item.getByRole("switch", { name: `Forward port ${localPort}` });
  await toggle.click({ force: true });
  await expect(toggle).not.toBeChecked();
  await expect(link).toHaveCount(0);
  await expect(icon).toHaveCount(0);
  await expect(toggle).toBeEnabled();
  // Something else takes it in the meantime.
  const taker = await listen(publicPort);
  await toggle.click({ force: true });
  await expect(item.getByRole("alert")).toHaveText(`Port ${publicPort} is already in use`);
  await expect(toggle).not.toBeChecked();
  await close(taker);
  await toggle.click({ force: true });
  await expect(toggle).toBeChecked();
  await expect(item.getByRole("alert")).toHaveCount(0);

  await page.reload();
  await expect(toggle).toBeChecked();
  await item.getByRole("button", { name: `Remove port ${localPort}` }).click();
  await expect(item).toHaveCount(0);
});

test("the public port can be the same as the local one", async ({ page, workbench }) => {
  const local = await listen(0, "127.0.0.1");
  const port = String(portOf(local));
  await workbench.open();
  await workbench.openRightPanel();
  const panel = workbench.panel("Right panel");
  await panel.getByLabel("Local port").fill(port);
  await panel.getByLabel("Remote port").fill(port);
  await page.keyboard.press("Enter");
  const item = panel.getByRole("listitem", { name: `Port ${port}` });
  await expect(item.getByRole("img", { name: "Up" })).toBeVisible();
  const opened = page.waitForEvent("popup");
  await item.getByRole("link", { name: port, exact: true }).click();
  await expect((await opened).locator("body")).toHaveText("hello from the session");
  await close(local);
  await expect(item.getByRole("img", { name: "Down" })).toBeVisible();
});

test("a port of another session is refused", async ({ page, workbench }) => {
  const free = await listen();
  const publicPort = portOf(free);
  await close(free);
  await workbench.open();
  await workbench.openRightPanel();
  const panel = workbench.panel("Right panel");
  const localInput = panel.getByLabel("Local port");
  await localInput.fill("1001");
  await panel.getByLabel("Remote port").fill(String(publicPort));
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("listitem")).toHaveCount(1);

  await workbench.addSession("other");
  await workbench.openRightPanel();
  await expect(panel.getByRole("listitem")).toHaveCount(0);
  await localInput.fill("1001");
  await panel.getByLabel("Remote port").fill("1002");
  await page.keyboard.press("Enter");
  await expect(panel).toContainText("The session main of e2e already uses this port");
  await expect(localInput).toBeFocused();
});
