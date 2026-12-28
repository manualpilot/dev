import { expect, SHELL, test, Workbench } from "./fixtures.ts";

const AREA = "Bottom panel";

const expectStatus = (workbench: Workbench, status: string, id?: string) =>
  expect(workbench.terminalStatus(id)).toHaveAccessibleName(status);

test.beforeEach(({ workbench }) => workbench.open());

test.describe("with a shell that tells how a command went", () => {
  test.use({ shellName: "bash" });

  test("a tab shows how the last command in its terminal went, in all windows", async ({
    page,
    workbench,
    context,
  }) => {
    const status = workbench.terminalStatus();
    const run = async (command: string) => {
      await page.keyboard.type(command);
      await page.keyboard.press("Enter");
    };
    const color = () => status.evaluate((mark) => getComputedStyle(mark).backgroundColor);
    const colors = new Set<string>();
    await expectStatus(workbench, "Idle");
    colors.add(await color());
    // Once it is there, the terminal takes the input.
    await expect(page.locator('.terminal-screen[style*="height:"] canvas')).toBeVisible();
    await workbench.focusFirstTerminal();
    await run("sleep 2");
    await expectStatus(workbench, "In progress");
    colors.add(await color());
    await expectStatus(workbench, "Succeeded");
    colors.add(await color());
    // A program can say itself that it waits, as AI agents do.
    await run("printf '\\e]7501;state=blocked\\a'; sleep 2");
    await expectStatus(workbench, "Waiting for you");
    colors.add(await color());
    await expectStatus(workbench, "Succeeded");
    await run("false");
    await expectStatus(workbench, "Failed");
    colors.add(await color());
    expect(colors.size).toBe(5);

    const other = await context.newPage();
    const otherWorkbench = new Workbench(other);
    await otherWorkbench.open();
    await expectStatus(otherWorkbench, "Failed");
    await page.bringToFront();
    await run("true");
    await expectStatus(otherWorkbench, "Succeeded");
    await other.close();

    // Each terminal has its own, also while another one shows, or while there is a field for its name.
    await run("sleep 3; false");
    await workbench.addTerminal();
    await expectStatus(workbench, "Idle", "terminal-2");
    await expectStatus(workbench, "In progress");
    await workbench.tabs(AREA).nth(0).dblclick();
    await expect(workbench.tabNameInput(AREA)).toBeVisible();
    await expectStatus(workbench, "Failed");
  });

  test("the icon of a terminal in a side panel shows this too", async ({ page, workbench }) => {
    await workbench.focusFirstTerminal();
    await workbench.dragTabToIcon([AREA, 0], ["left", 0]);
    await page.mouse.up();
    const input = workbench.sideInput("Left panel", SHELL);
    await expect(input).toBeFocused();
    await expectStatus(workbench, "Idle");
    await expect(page.locator('.terminal-screen[style*="height:"] canvas')).toBeVisible();
    await page.keyboard.type("sleep 1; false\n");
    await expectStatus(workbench, "In progress");
    await expectStatus(workbench, "Failed");
  });
});

test("only a terminal has a status", async ({ workbench }) => {
  await workbench.addFile("file");
  await expect(workbench.tabs("Main section")).toHaveText(["file"]);
  await expect(workbench.terminalStatus("file:file")).toHaveCount(0);
  await expectStatus(workbench, "Idle");
});
