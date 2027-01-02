import { expect, test } from "bun:test";
import type { TreeNodeData } from "@mantine/core";
import type { DatabaseObject } from "@manualpilot/mp-dev-server/databases";
import { Doc } from "yjs";
import {
  canOpen,
  getOpenMap,
  listOpenAtFirst,
  type ObjectNode,
  openAdded,
  toSourceNode,
} from "./object-nodes.ts";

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
    {
      type: "group",
      name: "Indexes",
      children: [
        { type: "index", name: "a", detail: "a" },
        { type: "index", name: "a", detail: "ü" },
      ],
    },
  ];
  const values = listValues(toSourceNode(SOURCE, { schema: { objects, functions: [], settings: [] } }));
  expect(new Set(values).size).toBe(11);
  // The data source, two groups and three tables.
  expect(values.filter(canOpen)).toHaveLength(6);
  expect(values).toEqual(expect.arrayContaining(listOpenAtFirst([SOURCE])));
});

test("a data source opens when it is added, unless someone has closed it before", () => {
  const doc = new Doc();
  openAdded(doc, 3);
  getOpenMap(doc).set("4", false);
  openAdded(doc, 4);
  expect(getOpenMap(doc).toJSON()).toEqual({ "3": true, "4": false });
});

test("a data source that cannot be read has the reason in it", () => {
  const { children } = toSourceNode(SOURCE, { error: "It is gone" });
  expect(children?.map(({ label }) => label)).toEqual(["It is gone"]);
  expect(children?.some(({ value }) => canOpen(value))).toBe(false);
});

test("a data source that cannot be reached keeps what was in it, and has the reason itself", () => {
  const schema = { objects: [{ type: "group", name: "Tables" }], functions: [], settings: [] } as const;
  const { children, nodeProps } = toSourceNode(SOURCE, { schema, error: "It is offline" });
  expect(children?.map(({ label }) => label)).toEqual(["Tables"]);
  expect(nodeProps?.content).toEqual({ source: SOURCE, isLoading: false, problem: "It is offline" });
  expect(toSourceNode(SOURCE, { schema }).nodeProps?.content).toEqual({ source: SOURCE, isLoading: false });
});

test("what is in a schema has the name of that with it, unless it can go without", () => {
  const source = { ...SOURCE, kind: "postgres" } as const;
  const toSchema = (name: string, isDefault?: true): DatabaseObject => ({
    type: "schema",
    name,
    ...(isDefault && { isDefault }),
    children: [{ type: "group", name: "Tables", children: [{ type: "table", name: "orders" }] }],
  });
  const objects = [toSchema("public", true), toSchema("sales")];
  const node = toSourceNode(source, { schema: { objects, functions: [], settings: [] } });
  const listTables = ({ nodeProps, children = [] }: TreeNodeData): unknown[] => {
    const content: ObjectNode = nodeProps?.content;
    const isTable = "object" in content && content.object.type === "table";
    return isTable ? [[content.schema, content.object.name]] : children.flatMap(listTables);
  };
  expect(listTables(node)).toEqual([
    [undefined, "orders"],
    ["sales", "orders"],
  ]);
  const values = listValues(node);
  expect(new Set(values).size).toBe(7);
  expect(listOpenAtFirst([source])).toEqual(["3/schema:public", "3/schema:public/group:Tables"]);
  expect(values).toEqual(expect.arrayContaining(listOpenAtFirst([source])));
  expect(values.filter(canOpen)).toHaveLength(7);
});

test("nothing opens in Redis but the data source, as the keys with a prefix are not in the tree", () => {
  const source = { ...SOURCE, kind: "redis" } as const;
  const objects: DatabaseObject[] = [
    { type: "prefix", name: "a:" },
    { type: "key", name: "a", detail: "hash" },
  ];
  const node = toSourceNode(source, { schema: { objects, functions: [], settings: [], keys: ["a", "a:1"] } });
  expect(listValues(node)).toEqual(["3", "3/prefix:a%3A", "3/key:a"]);
  expect(listValues(node).filter(canOpen)).toEqual(["3"]);
  expect(listOpenAtFirst([source])).toEqual([]);
});
