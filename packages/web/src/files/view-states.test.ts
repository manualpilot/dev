import { expect, test } from "bun:test";
import { getViewState, keepViewStates, moveViewState, updateViewState } from "./view-states.ts";

test("a change leaves the other parts and the other files alone", () => {
  updateViewState("session-1/a.md", { isPreview: true });
  updateViewState("session-1/a.md", { scroll: { left: 0, top: 10 } });
  updateViewState("session-1/b.md", { isPreview: false });
  expect(getViewState("session-1/a.md")).toEqual({ isPreview: true, scroll: { left: 0, top: 10 } });
  expect(getViewState("session-1/b.md")).toEqual({ isPreview: false });
  expect(getViewState("session-1/c.md")).toEqual({});
});

test("a file that moves takes the place of what was there, also from a buffer", () => {
  updateViewState("session-2:buffer-a", { isPreview: true });
  updateViewState("session-2/a.md", { scroll: { left: 0, top: 10 } });
  moveViewState("session-2:buffer-a", "session-2/a.md");
  expect(getViewState("session-2/a.md")).toEqual({ isPreview: true });
  moveViewState("session-2/unknown.md", "session-2/a.md");
  expect(getViewState("session-2/a.md")).toEqual({});
});

test("only those with a tab stay, and those of other sessions", () => {
  const names = ["session-3/a.md", "session-3/b.md", "session-3:buffer-a", "session-30/a.md"] as const;
  for (const name of names) updateViewState(name, { isPreview: true });
  keepViewStates("session-3", ["session-3/b.md"]);
  expect(names.filter((name) => getViewState(name).isPreview)).toEqual(["session-3/b.md", "session-30/a.md"]);
});
