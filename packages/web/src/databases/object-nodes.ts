import type { TreeNodeData } from "@mantine/core";
import type { DataSource } from "@manualpilot/mp-dev-server/data-sources";
import type { DatabaseObject, DatabaseSchema } from "@manualpilot/mp-dev-server/databases";

/** What a node of the tree is about. */
export type ObjectNode =
  | { source: DataSource; isLoading: boolean }
  /** With the data source that it is in. */
  | { source: DataSource; object: DatabaseObject }
  /** Why there is nothing in a data source. */
  | { error: string };

/** The value of the node for a data source. Those of what is in it start with this and a /. */
export function toSourceValue(id: number) {
  return String(id);
}

/** Whether this has rows. */
export function isTable({ type }: DatabaseObject) {
  return type === "table" || type === "view";
}

/** Whether there can be something in a node, by its value. */
export function canOpen(value: string) {
  const [type] = value.replace(/.*\//, "").split(":");
  return !["column", "index", "trigger", ""].includes(type ?? "");
}

/** The nodes that are open until someone closes them: the data sources, and their tables. */
export function listOpenAtFirst(sources: readonly DataSource[]) {
  return sources.flatMap(({ id }) => {
    const value = toSourceValue(id);
    return [value, toObjectValue(value, { type: "group", name: "Tables" })];
  });
}

/** Makes the node for a data source, with all that is known to be in it. */
export function toSourceNode(source: DataSource, state?: { schema?: DatabaseSchema; error?: string }) {
  const value = toSourceValue(source.id);
  const { schema, error } = state ?? {};
  const children =
    error === undefined
      ? schema?.objects.map((object) => toObjectNode(source, object, value))
      : [toNode(`${value}/`, error, { error })];
  return {
    ...toNode(value, source.name, { source, isLoading: !schema && error === undefined }),
    hasChildren: true,
    children,
  };
}

function toObjectNode(source: DataSource, object: DatabaseObject, parent: string): TreeNodeData {
  const { name, children = [] } = object;
  const value = toObjectValue(parent, object);
  return {
    ...toNode(value, name, { source, object }),
    children: children.map((child) => toObjectNode(source, child, value)),
  };
}

function toObjectValue(parent: string, { type, name }: Pick<DatabaseObject, "type" | "name">) {
  // The name can have any character.
  return `${parent}/${type}:${encodeURIComponent(name)}`;
}

function toNode(value: string, label: string, content: ObjectNode): TreeNodeData {
  return { value, label, nodeProps: { content } };
}
