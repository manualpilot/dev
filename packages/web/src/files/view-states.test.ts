import { expect, test } from "bun:test";
import {
  forgetViewStates,
  getViewState,
  keepViewStates,
  moveViewStates,
  updateViewState,
} from "./view-states.ts";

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
  moveViewStates("session-2:buffer-a", "session-2/a.md");
  expect(getViewState("session-2/a.md")).toEqual({ isPreview: true });
  moveViewStates("session-2/unknown.md", "session-2/a.md");
  expect(getViewState("session-2/a.md")).toEqual({});
});

test("the files in a directory move along, and the old ones stay until they are forgotten", () => {
  const names = ["session-4/docs/a.md", "session-4/docs/b/c.md", "session-4/docs.md"] as const;
  for (const name of names) updateViewState(name, { isPreview: true });
  updateViewState("session-4/notes/old.md", { isPreview: true });
  moveViewStates("session-4/docs", "session-4/notes");
  expect(getViewState("session-4/notes/a.md")).toEqual({ isPreview: true });
  expect(getViewState("session-4/notes/b/c.md")).toEqual({ isPreview: true });
  expect(getViewState("session-4/notes/old.md")).toEqual({});
  expect(names.filter((name) => getViewState(name).isPreview)).toEqual([...names]);
  forgetViewStates("session-4/docs");
  expect(names.filter((name) => getViewState(name).isPreview)).toEqual(["session-4/docs.md"]);
});

test("files stay without a tab, and the others do not", () => {
  const names = [
    "session-3/a.md",
    "session-3:buffer-a",
    "session-3:buffer-b",
    "session-3:external:/a.md",
    "session-30:buffer-a",
  ] as const;
  for (const name of names) updateViewState(name, { isPreview: true });
  keepViewStates("session-3", ["session-3:buffer-b"]);
  expect(names.filter((name) => getViewState(name).isPreview)).toEqual([
    "session-3/a.md",
    "session-3:buffer-b",
    "session-30:buffer-a",
  ]);
});

test("only the last files stay without a tab", () => {
  const names = Array.from({ length: 203 }, (_, index) => `session-5/${index}.md` as const);
  for (const name of names) updateViewState(name, { isPreview: true });
  updateViewState("session-5/0.md", { isPreview: true });
  keepViewStates("session-5", ["session-5/1.md"]);
  const gone = names.filter((name) => !getViewState(name).isPreview);
  expect(gone).toEqual(["session-5/2.md", "session-5/3.md"]);
});
