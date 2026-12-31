import type { DatabaseObject } from "./types.ts";

const GROUPS = [
  { type: "table", name: "Tables" },
  { type: "view", name: "Views" },
  { type: "index", name: "Indexes" },
  { type: "trigger", name: "Triggers" },
] as const;

/** Puts objects in groups by their type, without those that would be empty. */
export function groupObjects(objects: readonly DatabaseObject[]) {
  const groups = GROUPS.map(
    ({ type, name }): DatabaseObject => ({
      type: "group",
      name,
      children: objects.filter((object) => object.type === type),
    }),
  );
  return groups.filter(({ children }) => children?.length);
}
