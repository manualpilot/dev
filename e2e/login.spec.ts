import type { Page } from "@playwright/test";
import { expect, PASSWORD, test, WORKSPACE } from "./fixtures.ts";

test.describe("without a login", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  async function logIn(page: Page, password: string) {
    await page.getByLabel("Password").fill(password);
    await page.keyboard.press("Enter");
  }

  test("the page only loads what it needs to log in", async ({ page }) => {
    const paths: string[] = [];
    let size = 0;
    page.on("response", async (response) => {
      if (!response.url().startsWith("http")) return;
      paths.push(new URL(response.url()).pathname);
      size += (await response.body()).length;
    });
    await page.goto(WORKSPACE, { waitUntil: "networkidle" });
    await expect(page.getByLabel("Password")).toBeFocused();
    expect(paths.map((path) => path.replace(/^.*\./, "")).sort()).toEqual([WORKSPACE, "css", "js"].sort());
    expect(size).toBeLessThan(10_000);
  });

  test("the page has icons that load", async ({ page }) => {
    await page.goto(WORKSPACE);
    const icons = page.locator('link[rel="icon"], link[rel="apple-touch-icon"]');
    const urls = await icons.evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
    const types = await Promise.all(
      urls.map(async (url) => (await page.request.get(url)).headers()["content-type"]),
    );
    expect(types).toEqual(["image/png", "image/svg+xml", "image/png"]);
  });

  test("the right password opens the page that was asked for", async ({ page, context }) => {
    await page.goto(WORKSPACE);
    await logIn(page, "wrong");
    await expect(page.getByRole("alert")).toHaveText("Wrong password");
    await logIn(page, PASSWORD);
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page).toHaveURL(WORKSPACE);
    const [cookie] = await context.cookies();
    expect(cookie).toMatchObject({ httpOnly: true, secure: true });
    await page.reload();
    await expect(page.getByRole("main")).toBeVisible();
  });

  test("the third wrong password leaves nothing to try", async ({ page }) => {
    await page.goto("/");
    for (const password of ["a", "b"]) {
      await logIn(page, password);
      await expect(page.getByRole("alert")).toHaveText("Wrong password");
    }
    await logIn(page, "c");
    await expect(page.getByText("Forbidden")).toBeVisible();
    await expect(page.getByLabel("Password")).toHaveCount(0);
  });
});

test("an open page asks for the password once the login has ended", async ({ page, context, workbench }) => {
  await workbench.open();
  await context.clearCookies();
  await workbench.menuButton("File").click();
  await expect(page.getByLabel("Password")).toBeVisible();
});

test("so does one that has lost its connection", async ({ page, context, workbench }) => {
  let isCut = false;
  let cut = () => {};
  await page.routeWebSocket(/\/api\/documents/, (socket) => {
    if (isCut) return void socket.close();
    socket.connectToServer();
    cut = () => socket.close();
  });
  await workbench.open();
  await context.clearCookies();
  isCut = true;
  cut();
  await expect(page.getByLabel("Password")).toBeVisible();
});
