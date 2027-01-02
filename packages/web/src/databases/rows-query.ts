import { READS } from "@manualpilot/mp-dev-server/redis-reads";
import { DIALECTS, ROW_LIMIT, selectRows } from "./dialects.ts";
import { isTable, type ObjectNode } from "./object-nodes.ts";
import { quoteKey } from "./redis-completions.ts";

/** How many keys a scan looks at to find those with a prefix. The server does nothing else until it is done. */
const SCAN_SIZE = 1_000_000;

/**
 * Writes the query for the rows of a table or a view, for the keys with a prefix, or for what a key has. Nothing else has
 * one.
 */
export function toRowsQuery({ source, object, schema }: Extract<ObjectNode, { object: unknown }>) {
  if (source.kind !== "redis") {
    return isTable(object) ? selectRows({ schema, name: object.name }, DIALECTS[source.kind]) : undefined;
  }
  if (object.type === "prefix") {
    return `SCAN 0 MATCH ${quoteKey(`${escapePattern(object.name)}*`)} COUNT ${SCAN_SIZE}`;
  }
  if (object.type !== "key") return;
  // For others, it only says what type they are.
  const [command, ...rest] = READS[object.detail ?? ""]?.(ROW_LIMIT) ?? ["TYPE"];
  return [command, quoteKey(object.name), ...rest].join(" ");
}

/** Makes a pattern for only this name, which is written as it can be between double quotes, and so is the pattern. */
function escapePattern(name: string) {
  return name.replace(/\\[\s\S]|[*?[]/g, (found) => {
    if (found === "\\\\") return found + found;
    return found.startsWith("\\") ? found : `\\\\${found}`;
  });
}
