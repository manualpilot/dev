import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Page } from "@playwright/test";
import { expect, sideViewTitle, test, type Workbench } from "./fixtures.ts";

const SIDES = [
  { side: "left", other: "right", panel: "Left panel", otherPanel: "Right panel" },
  { side: "right", other: "left", panel: "Right panel", otherPanel: "Left panel" },
] as const;

const expectIcons = async (workbench: Workbench, side: "left" | "right", names: string[]) => {
  await expect
    .poll(() => workbench.icons(side).evaluateAll((icons) => icons.map((icon) => icon.ariaLabel)))
    .toEqual(names);
};

test.beforeEach(async ({ workbench }) => {
  await workbench.open();
  await workbench.openRightPanel();
});

/** Drags the first icon in a bar to the other one, also if that has no icons. */
const dragAcross = async (page: Page, workbench: Workbench, from: "left" | "right") => {
  const { width } = page.viewportSize() ?? { width: 0 };
  const x = (from === "left" ? 1 : -1) * (width - 40);
  await workbench.dragIcon([from, 0], [from, 0], { x, y: 0 });
  await page.mouse.up();
};

for (const { side, other, panel, otherPanel } of SIDES) {
  const title = sideViewTitle(panel);
  const otherTitle = sideViewTitle(otherPanel);

  test.describe(`${side} bar`, () => {
    test("dragging an icon moves it, which survives a reload", async ({ page, workbench }) => {
      await workbench.bringOtherIcon(panel);
      await expectIcons(workbench, side, [otherTitle, title]);

      await workbench.dragIcon([side, 0], [side, 1]);
      await page.mouse.up();
      await expectIcons(workbench, side, [title, otherTitle]);
      await workbench.dragIcon([side, 1], [side, 0]);
      await page.mouse.up();
      await expectIcons(workbench, side, [otherTitle, title]);
      await workbench.dragIcon([side, 0], [side, 1]);
      await page.mouse.up();
      await expectIcons(workbench, side, [title, otherTitle]);

      await page.reload();
      await expectIcons(workbench, side, [title, otherTitle]);
      // The panel goes on showing the same view.
      await expect(workbench.icon(otherPanel)).toHaveAttribute("aria-pressed", "true");
      await expect(workbench.panel(panel)).toContainText(otherTitle);
    });

    test("an icon dragged to the other bar takes its view along, also after a reload", async ({
      page,
      workbench,
    }) => {
      const expectMoved = async () => {
        await expectIcons(workbench, side, []);
        await expectIcons(workbench, other, [title, otherTitle]);
        await expect(workbench.icon(panel)).toHaveAttribute("aria-pressed", "true");
        await expect(workbench.icon(otherPanel)).toHaveAttribute("aria-pressed", "false");
        await expect(workbench.panel(otherPanel)).toContainText(title);
      };

      await workbench.dragIcon([side, 0], [other, 0]);
      await page.mouse.up();
      await expectMoved();
      await expect(workbench.icon(panel)).toBeFocused();

      await page.reload();
      await expectMoved();

      // From there on it opens and closes the panel on its new side.
      await workbench.icon(panel).click();
      await expect(workbench.panel(otherPanel)).toHaveCount(0);
      await workbench.icon(panel).click();
      await expect(workbench.panel(otherPanel)).toContainText(title);

      await dragAcross(page, workbench, other);
      await expectIcons(workbench, side, [title]);
      await expectIcons(workbench, other, [otherTitle]);
      await expect(workbench.panel(panel)).toContainText(title);
      // It was the active one, so the one next to it took over.
      await expect(workbench.icon(otherPanel)).toHaveAttribute("aria-pressed", "true");
      await expect(workbench.panel(otherPanel)).toContainText(otherTitle);
    });

    test("an icon can be dropped below the last one in the other bar", async ({ page, workbench }) => {
      await workbench.dragIcon([side, 0], [other, 0], { x: 0, y: 200 });
      await page.mouse.up();
      await expectIcons(workbench, side, []);
      await expectIcons(workbench, other, [otherTitle, title]);

      // Moving an inactive icon leaves the active one on its old side as it is.
      await dragAcross(page, workbench, other);
      await expectIcons(workbench, side, [otherTitle]);
      await expectIcons(workbench, other, [title]);
      await expect(workbench.icon(panel)).toHaveAttribute("aria-pressed", "true");
      await expect(workbench.panel(otherPanel)).toContainText(title);
    });

    test("dragging an icon neither opens nor closes a panel", async ({ page, workbench }) => {
      await workbench.bringOtherIcon(panel);
      await workbench.dragIcon([side, 0], [side, 1]);
      await page.mouse.up();
      await expectIcons(workbench, side, [title, otherTitle]);
      await expect(workbench.panel(panel)).toContainText(otherTitle);

      await dragAcross(page, workbench, side);
      await expectIcons(workbench, other, [title]);
      await workbench.icon(panel).click();
      await expect(workbench.panel(otherPanel)).toHaveCount(0);
      await workbench.dragIcon([side, 0], [other, 0]);
      await page.mouse.up();
      await expectIcons(workbench, other, [otherTitle, title]);
      await expect(workbench.panel(otherPanel)).toHaveCount(0);

      await dragAcross(page, workbench, other);
      await expectIcons(workbench, side, [otherTitle]);
      await expect(workbench.panel(otherPanel)).toHaveCount(0);
      await expect(workbench.panel(panel)).toContainText(otherTitle);
      await workbench.icon(panel).click();
      await expect(workbench.panel(otherPanel)).toContainText(title);
    });

    test("an icon let go away from its place, but nearest to it, goes back without a click", async ({
      page,
      workbench,
    }) => {
      await workbench.bringOtherIcon(panel);
      const icon = workbench.icons(side).nth(1);
      // Once it no longer slides.
      await expect.poll(async () => Math.round((await icon.boundingBox())?.y ?? 0)).toBe(72);
      const box = await icon.boundingBox();
      const inward = side === "left" ? 1 : -1;
      for (const offset of [
        { x: 0, y: 200 },
        { x: inward * 300, y: 0 },
      ]) {
        await workbench.dragIcon([side, 1], [side, 1], offset);
        await page.mouse.up();
        await expect.poll(() => icon.boundingBox()).toEqual(box);
        await expect(icon).toHaveAttribute("aria-pressed", "false");
        await expectIcons(workbench, side, [otherTitle, title]);
      }

      // A press that slips a little is still a click.
      await workbench.dragIcon([side, 1], [side, 1], { x: 0, y: 7 });
      await page.mouse.up();
      await expect(icon).toHaveAttribute("aria-pressed", "true");
    });

    test("the last icon can be dragged out, which leaves no panel until one comes back", async ({
      page,
      workbench,
    }) => {
      const outward = side === "left" ? 1 : -1;
      await workbench.drag(panel, outward * 40);
      const size = await workbench.size(panel);
      const otherSize = await workbench.size(otherPanel);

      await workbench.dragIcon([side, 0], [other, 0]);
      await page.mouse.up();
      const expectEmpty = async () => {
        await expectIcons(workbench, side, []);
        await expectIcons(workbench, other, [title, otherTitle]);
        await expect(workbench.panel(panel)).toHaveCount(0);
        await expect(workbench.handle(panel)).toHaveCount(0);
        await expect(workbench.panel(otherPanel)).toContainText(title);
        await expect.poll(() => workbench.size(otherPanel)).toBe(otherSize);
      };
      await expectEmpty();
      await page.reload();
      await expectEmpty();

      // Resizing the other panel does not lose the size of the one that is gone.
      await workbench.drag(otherPanel, -outward * 40);
      await expect.poll(() => workbench.size(otherPanel)).toBe(otherSize + 40);

      await dragAcross(page, workbench, other);
      await expectIcons(workbench, side, [title]);
      await expectIcons(workbench, other, [otherTitle]);
      await expect(workbench.panel(panel)).toContainText(title);
      await expect.poll(() => workbench.size(panel)).toBe(size);
      await expect.poll(() => workbench.size(otherPanel)).toBe(otherSize + 40);
    });

    test("a closed panel is still closed when its bar gets an icon again", async ({ page, workbench }) => {
      await workbench.icon(panel).click();
      await expect(workbench.panel(panel)).toHaveCount(0);
      await workbench.dragIcon([side, 0], [other, 0]);
      await page.mouse.up();
      await expectIcons(workbench, side, []);

      await dragAcross(page, workbench, other);
      await expectIcons(workbench, side, [title]);
      await expect(workbench.panel(panel)).toHaveCount(0);
      await workbench.icon(panel).click();
      await expect(workbench.panel(panel)).toContainText(title);
    });
  });
}

test("the other icons make way during a drag, in the bar that the pointer is nearest to", async ({
  page,
  workbench,
}) => {
  const tops = async (side: "left" | "right") => {
    const boxes = await Promise.all((await workbench.icons(side).all()).map((icon) => icon.boundingBox()));
    return boxes.map((box) => Math.round(box?.y ?? Number.NaN));
  };
  expect(await tops("left")).toEqual([40]);
  expect(await tops("right")).toEqual([40]);

  const { width } = page.viewportSize() ?? { width: 0 };
  await workbench.dragIcon(["left", 0], ["right", 0]);
  await expect.poll(() => tops("right")).toEqual([72]);
  await page.mouse.move(width / 2 + 50, 86, { steps: 5 });
  await expect.poll(() => tops("right")).toEqual([40]);
  await page.mouse.move(width / 2 + 50, 54, { steps: 5 });
  await expect.poll(() => tops("right")).toEqual([72]);
  await page.mouse.move(width / 2 - 50, 54, { steps: 5 });
  await expect.poll(() => tops("right")).toEqual([40]);
  await page.mouse.up();
  await expectIcons(workbench, "left", ["Worktree"]);
  await expectIcons(workbench, "right", ["Port Forwarding"]);

  await workbench.bringOtherIcon("Left panel");
  await expect.poll(() => tops("left")).toEqual([40, 72]);
  await workbench.dragIcon(["left", 0], ["left", 1]);
  await expect.poll(async () => (await tops("left")).slice(1)).toEqual([40]);
  await page.mouse.move(18, 54, { steps: 5 });
  await expect.poll(async () => (await tops("left")).slice(1)).toEqual([72]);
  await page.mouse.up();
  await expectIcons(workbench, "left", ["Port Forwarding", "Worktree"]);
});

test("no tooltip shows during a drag", async ({ page, workbench }) => {
  const tooltip = page.getByRole("tooltip");
  await workbench.icon("Left panel").hover();
  await expect(tooltip).toHaveText("Worktree");
  await workbench.dragIcon(["left", 0], ["left", 0], { x: 0, y: 32 });
  await expect(tooltip).toHaveCount(0);

  // In one jump, so that the pointer gets to the other bar before the icon does.
  const box = await workbench.icons("right").first().boundingBox();
  if (!box) throw new Error("the icon is not visible");
  await page.mouse.move(box.x + 14, box.y + 14);
  await page.waitForTimeout(200);
  await expect(tooltip).toHaveCount(0);
  await page.mouse.up();
  await expect(workbench.icons("right")).toHaveCount(2);
});

test.describe("icons that are in the layout already", () => {
  /** Puts icons in the layout, as another browser would. */
  const placeIcons = async (
    server: { url: string; cookie: { name: string; value: string } },
    places: Record<string, { side: string; position: number }>,
  ) => {
    const url = new URL("/api/documents", server.url);
    url.protocol = "ws:";
    const headers = { cookie: `${server.cookie.name}=${server.cookie.value}` };
    class LoggedInWebSocket extends WebSocket {
      constructor(address: string) {
        super(address, { headers } as never);
      }
    }
    const provider = new HocuspocusProvider({
      url: url.href,
      name: "layout",
      WebSocketPolyfill: LoggedInWebSocket,
    });
    const icons = provider.document.getMap("icons");
    for (const [id, place] of Object.entries(places)) icons.set(id, place);
    await expect.poll(() => provider.isSynced && !provider.hasUnsyncedChanges).toBe(true);
    provider.destroy();
  };

  test("are left out if they have no view, and the other views are where they are at first", async ({
    server,
    workbench,
  }) => {
    await placeIcons(server, {
      gone: { side: "left", position: 0.5 },
      worktree: { side: "right", position: 0.5 },
    });
    await expectIcons(workbench, "left", []);
    await expectIcons(workbench, "right", ["Port Forwarding", "Worktree"]);
    // The only view that the left panel had is on the other side.
    await expect(workbench.panel("Left panel")).toHaveCount(0);
  });
});
