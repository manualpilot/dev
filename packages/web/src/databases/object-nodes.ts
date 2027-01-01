import type { TreeNodeData } from "@mantine/core";
import type { DataSource } from "@manualpilot/mp-dev-server/data-sources";
import type { DatabaseObject, DatabaseSchema } from "@manualpilot/mp-dev-server/databases";

/** What a node of the tree is about. */
export type ObjectNode =
  /** The problem is why what is in it can be out of date. */
  | { source: DataSource; isLoading: boolean; problem?: string }
  /** With the data source that it is in, and the schema if that has to be in its name. */
  | { source: DataSource; object: DatabaseObject; schema?: string }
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

/** Whether what is in a schema has to have the name of that before its own. */
export function needsSchema(schema: DatabaseObject | undefined): schema is DatabaseObject {
  return schema !== undefined && !schema.isDefault;
}

/** Whether there can be something in a node, by its value. */
export function canOpen(value: string) {
  const [type] = value.replace(/.*\//, "").split(":");
  return !["column", "index", "trigger", ""].includes(type ?? "");
}

/** The nodes that are open until someone closes them: the data sources, and their tables, or those that are public. */
export function listOpenAtFirst(sources: readonly DataSource[]) {
  return sources.flatMap(({ id, kind }) => {
    const value = toSourceValue(id);
    const tables = { type: "group", name: "Tables" } as const;
    if (kind !== "postgres") return [value, toObjectValue(value, tables)];
    const schema = toObjectValue(value, { type: "schema", name: "public" });
    return [value, schema, toObjectValue(schema, tables)];
  });
}

/** Makes the node for a data source, with all that is known to be in it. */
export function toSourceNode(source: DataSource, state?: { schema?: DatabaseSchema; error?: string }) {
  const value = toSourceValue(source.id);
  const { schema, error } = state ?? {};
  const hasError = error !== undefined;
  const children = schema
    ? schema.objects.map((object) => toObjectNode(source, object, value))
    : hasError
      ? [toNode(`${value}/`, error, { error })]
      : undefined;
  return {
    ...toNode(value, source.name, {
      source,
      isLoading: !schema && !hasError,
      ...(schema && hasError && { problem: error }),
    }),
    hasChildren: true,
    children,
  };
}

function toObjectNode(
  source: DataSource,
  object: DatabaseObject,
  parent: string,
  schema?: string,
): TreeNodeData {
  const { type, name, children = [] } = object;
  const value = toObjectValue(parent, object);
  const inner = type === "schema" && needsSchema(object) ? name : schema;
  return {
    ...toNode(value, name, { source, object, ...(schema !== undefined && { schema }) }),
    children: children.map((child) => toObjectNode(source, child, value, inner)),
  };
}

function toObjectValue(parent: string, { type, name, detail = "" }: Omit<DatabaseObject, "children">) {
  // In MySQL, two tables can have an index with the same name.
  const names = type === "index" ? [name, detail] : [name];
  // They can have any character.
  return `${parent}/${type}:${names.map(encodeURIComponent).join(":")}`;
}

function toNode(value: string, label: string, content: ObjectNode): TreeNodeData {
  return { value, label, nodeProps: { content } };
}
