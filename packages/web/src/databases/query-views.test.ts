import { expect, test } from "bun:test";
import { createQueryId, isQueryId, parseQueryName, toDataSourceId } from "./query-views.ts";

test("the id of a query has that of its data source, and is another one each time", () => {
  const id = createQueryId(12);
  expect(toDataSourceId(id)).toBe(12);
  expect(createQueryId(12)).not.toBe(id);
  expect(parseQueryName(`session-3:${id}`)).toEqual({ session: "session-3", sourceId: 12 });
});

test("the ids of other views are not for a query", () => {
  for (const id of [
    "query-",
    "query-1",
    "query-0-a",
    "query-a-b",
    "buffer-1-a",
    "file:query-1-a",
    "worktree",
  ]) {
    expect(isQueryId(id)).toBe(false);
  }
  expect(parseQueryName("session-1:buffer-a")).toBeUndefined();
  expect(parseQueryName("session-1/query-1-a")).toBeUndefined();
});
