import { expect, test } from "bun:test";
import type { TreeNodeData } from "@mantine/core";
import type { DatabaseObject } from "@manualpilot/mp-dev-server/databases";
import { canOpen, listOpenAtFirst, toSourceNode } from "./object-nodes.ts";

const SOURCE = { id: 3, kind: "sqlite", name: "app.db", location: "app.db", revision: 0 } as const;

const listValues = ({ value, children = [] }: TreeNodeData): string[] => [
  value,
  ...children.flatMap(listValues),
];

test("every object has a value of its own, whatever is in its name", () => {
  const table = (name: string): DatabaseObject => ({
    type: "table",
    name,
    children: [{ type: "column", name }],
  });
  const objects: DatabaseObject[] = [
    { type: "group", name: "Tables", children: [table("a"), table("a/b:c"), table("ü")] },
    { type: "group", name: "Indexes", children: [{ type: "index", name: "a" }] },
  ];
  const values = listValues(toSourceNode(SOURCE, { schema: { objects, functions: [], settings: [] } }));
  expect(new Set(values).size).toBe(10);
  // The data source, two groups and three tables.
  expect(values.filter(canOpen)).toHaveLength(6);
  expect(values).toEqual(expect.arrayContaining(listOpenAtFirst([SOURCE])));
});

test("a data source that cannot be read has the reason in it", () => {
  const { children } = toSourceNode(SOURCE, { error: "It is gone" });
  expect(children?.map(({ label }) => label)).toEqual(["It is gone"]);
  expect(children?.some(({ value }) => canOpen(value))).toBe(false);
});
