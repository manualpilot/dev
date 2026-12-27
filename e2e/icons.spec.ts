import { HocuspocusProvider } from "@hocuspocus/provider";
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
});

for (const { side, other, panel, otherPanel } of SIDES) {
  const title = (view: number) => sideViewTitle(panel, view);
  const names = (...views: number[]) => views.map(title);
  const otherNames = (...views: number[]) => views.map((view) => sideViewTitle(otherPanel, view));

  test.describe(`${side} bar`, () => {
    test("dragging an icon moves it, which survives a reload", async ({ page, workbench }) => {
      await workbench.dragIcon([side, 0], [side, 2]);
      await page.mouse.up();
      await expectIcons(workbench, side, names(2, 3, 1));

      await workbench.dragIcon([side, 1], [side, 0]);
      await page.mouse.up();
      await expectIcons(workbench, side, names(3, 2, 1));
      await expectIcons(workbench, other, otherNames(1, 2, 3));

      await page.reload();
      await expectIcons(workbench, side, names(3, 2, 1));
      // The panel goes on showing the same view.
      await expect(workbench.icon(panel, 1)).toHaveAttribute("aria-pressed", "true");
      await expect(workbench.panel(panel)).toContainText(title(1));
    });

    test("an icon dragged to the other bar takes its view along, also after a reload", async ({
      page,
      workbench,
    }) => {
      const expectMoved = async () => {
        await expectIcons(workbench, side, names(2, 3));
        await expectIcons(workbench, other, [...otherNames(1), ...names(1), ...otherNames(2, 3)]);
        await expect(workbench.icon(panel, 1)).toHaveAttribute("aria-pressed", "true");
        await expect(workbench.icon(otherPanel, 1)).toHaveAttribute("aria-pressed", "false");
        await expect(workbench.panel(otherPanel)).toContainText(title(1));
        // It was the active one, so the next one took over.
        await expect(workbench.icon(panel, 2)).toHaveAttribute("aria-pressed", "true");
        await expect(workbench.panel(panel)).toContainText(title(2));
      };

      await workbench.dragIcon([side, 0], [other, 1]);
      await page.mouse.up();
      await expectMoved();
      await expect(workbench.icon(panel, 1)).toBeFocused();

      await page.reload();
      await expectMoved();

      // From there on it opens and closes the panel on its new side.
      await workbench.icon(panel, 1).click();
      await expect(workbench.panel(otherPanel)).toHaveCount(0);
      await expect(workbench.panel(panel)).toBeVisible();

      await workbench.dragIcon([other, 1], [side, 0]);
      await page.mouse.up();
      await expectIcons(workbench, side, names(1, 2, 3));
      await expectIcons(workbench, other, otherNames(1, 2, 3));
    });

    test("an icon can be dropped below the last one in the other bar", async ({ page, workbench }) => {
      await workbench.dragIcon([side, 1], [other, 2], { x: 0, y: 200 });
      await page.mouse.up();
      await expectIcons(workbench, side, names(1, 3));
      await expectIcons(workbench, other, [...otherNames(1, 2, 3), title(2)]);
      // Moving an inactive icon leaves the active one on its old side as it is.
      await expect(workbench.icon(panel, 1)).toHaveAttribute("aria-pressed", "true");
    });

    test("dragging an icon neither opens nor closes a panel", async ({ page, workbench }) => {
      await workbench.icon(otherPanel, 1).click();
      await expect(workbench.panel(otherPanel)).toHaveCount(0);

      await workbench.dragIcon([side, 0], [side, 1]);
      await page.mouse.up();
      await expectIcons(workbench, side, names(2, 1, 3));
      await expect(workbench.panel(panel)).toContainText(title(1));

      await workbench.dragIcon([side, 0], [other, 0]);
      await page.mouse.up();
      await expectIcons(workbench, other, [title(2), ...otherNames(1, 2, 3)]);
      await expect(workbench.panel(otherPanel)).toHaveCount(0);
      await expect(workbench.panel(panel)).toBeVisible();

      await workbench.icon(panel, 2).click();
      await expect(workbench.panel(otherPanel)).toContainText(title(2));
    });

    test("an icon let go away from its place, but nearest to it, goes back without a click", async ({
      page,
      workbench,
    }) => {
      const icon = workbench.icons(side).nth(2);
      const box = await icon.boundingBox();
      const inward = side === "left" ? 1 : -1;
      for (const offset of [
        { x: 0, y: 200 },
        { x: inward * 300, y: 0 },
      ]) {
        await workbench.dragIcon([side, 2], [side, 2], offset);
        await page.mouse.up();
        await expect.poll(() => icon.boundingBox()).toEqual(box);
        await expect(icon).toHaveAttribute("aria-pressed", "false");
        await expectIcons(workbench, side, names(1, 2, 3));
      }

      // A press that slips a little is still a click.
      await workbench.dragIcon([side, 2], [side, 2], { x: 0, y: 7 });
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

      for (const count of [2, 1, 0]) {
        await workbench.dragIcon([side, 0], [other, 0]);
        await page.mouse.up();
        await expect(workbench.icons(side)).toHaveCount(count);
      }
      const expectEmpty = async () => {
        await expectIcons(workbench, side, []);
        await expectIcons(workbench, other, [...names(3, 2, 1), ...otherNames(1, 2, 3)]);
        await expect(workbench.panel(panel)).toHaveCount(0);
        await expect(workbench.handle(panel)).toHaveCount(0);
        await expect(workbench.panel(otherPanel)).toContainText(title(3));
        await expect.poll(() => workbench.size(otherPanel)).toBe(otherSize);
      };
      await expectEmpty();
      await page.reload();
      await expectEmpty();

      // Resizing the other panel does not lose the size of the one that is gone.
      await workbench.drag(otherPanel, -outward * 40);
      await expect.poll(() => workbench.size(otherPanel)).toBe(otherSize + 40);

      const { width } = page.viewportSize() ?? { width: 0 };
      await workbench.dragIcon([other, 0], [other, 0], { x: -outward * (width - 40), y: 100 });
      await page.mouse.up();
      await expectIcons(workbench, side, names(3));
      await expectIcons(workbench, other, [...names(2, 1), ...otherNames(1, 2, 3)]);
      await expect(workbench.panel(panel)).toContainText(title(3));
      await expect.poll(() => workbench.size(panel)).toBe(size);
      await expect.poll(() => workbench.size(otherPanel)).toBe(otherSize + 40);
    });

    test("a closed panel is still closed when its bar gets an icon again", async ({ page, workbench }) => {
      await workbench.icon(panel, 1).click();
      await expect(workbench.panel(panel)).toHaveCount(0);
      for (const count of [2, 1, 0]) {
        await workbench.dragIcon([side, 0], [other, 0]);
        await page.mouse.up();
        await expect(workbench.icons(side)).toHaveCount(count);
      }

      const { width } = page.viewportSize() ?? { width: 0 };
      await workbench.dragIcon([other, 0], [other, 0], {
        x: (side === "left" ? -1 : 1) * (width - 40),
        y: 0,
      });
      await page.mouse.up();
      await expectIcons(workbench, side, names(3));
      await expect(workbench.panel(panel)).toHaveCount(0);
      await workbench.icon(panel, 3).click();
      await expect(workbench.panel(panel)).toContainText(title(3));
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
  const rest = [40, 72, 104];
  expect(await tops("left")).toEqual(rest);
  expect(await tops("right")).toEqual(rest);

  await workbench.dragIcon(["left", 0], ["left", 1]);
  await expect.poll(async () => (await tops("left")).slice(1)).toEqual([40, 104]);

  const { width } = page.viewportSize() ?? { width: 0 };
  await page.mouse.move(width / 2 + 50, 86, { steps: 5 });
  await expect.poll(async () => (await tops("left")).slice(1)).toEqual([40, 72]);
  await expect.poll(() => tops("right")).toEqual([40, 104, 136]);

  await page.mouse.move(18, 54, { steps: 5 });
  await expect.poll(async () => (await tops("left")).slice(1)).toEqual([72, 104]);
  await expect.poll(() => tops("right")).toEqual(rest);
  await page.mouse.up();
  await expectIcons(workbench, "left", ["Worktree", "Left view 2", "Left view 3"]);
  await expectIcons(workbench, "right", ["Port Forwarding", "Right view 2", "Right view 3"]);
});

test("no tooltip shows during a drag", async ({ page, workbench }) => {
  const tooltip = page.getByRole("tooltip");
  await workbench.icon("Left panel", 1).hover();
  await expect(tooltip).toHaveText("Worktree");
  await workbench.dragIcon(["left", 0], ["left", 1]);
  await expect(tooltip).toHaveCount(0);

  // In one jump, so that the pointer gets to the other bar before the icon does.
  const box = await workbench.icons("right").nth(1).boundingBox();
  if (!box) throw new Error("the icon is not visible");
  await page.mouse.move(box.x + 14, box.y + 14);
  await page.waitForTimeout(200);
  await expect(tooltip).toHaveCount(0);
  await page.mouse.up();
  await expect(workbench.icons("right")).toHaveCount(4);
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
      "right-2": { side: "left", position: -1 },
      gone: { side: "left", position: 0.5 },
      worktree: { side: "right", position: 0.5 },
    });
    await expectIcons(workbench, "left", ["Right view 2", "Left view 2", "Left view 3"]);
    await expectIcons(workbench, "right", ["Port Forwarding", "Worktree", "Right view 3"]);
    // The view that the left panel showed is on the other side.
    await expect(workbench.panel("Left panel")).toContainText("Placeholder for right view 2");
  });

  test("make room for one between them if they have the same position", async ({
    server,
    page,
    workbench,
  }) => {
    await placeIcons(server, {
      worktree: { side: "left", position: 1 },
      "left-2": { side: "left", position: 1 },
      forwards: { side: "left", position: 1 },
    });
    await expectIcons(workbench, "left", ["Worktree", "Left view 2", "Port Forwarding", "Left view 3"]);
    await workbench.dragIcon(["left", 3], ["left", 1]);
    await page.mouse.up();
    await expectIcons(workbench, "left", ["Worktree", "Left view 3", "Left view 2", "Port Forwarding"]);
    await workbench.dragIcon(["left", 0], ["left", 2]);
    await page.mouse.up();
    await expectIcons(workbench, "left", ["Left view 3", "Left view 2", "Worktree", "Port Forwarding"]);
  });
});
