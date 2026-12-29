import type { Cell, QueryResult, StatementResult } from "@manualpilot/mp-dev-server/databases";

/** What came of a statement in a few words, such as "3 rows". Undefined for one that there is nothing to say about. */
export function describeStatement(result: StatementResult) {
  if ("rows" in result) {
    const count = countRows(result.rows.length);
    return result.hasMore ? `First ${count}` : count;
  }
  return result.changes === undefined ? undefined : `${countRows(result.changes)} changed`;
}

/** The same for a whole query, with how long it took. */
export function describeQuery({ results, error, duration }: QueryResult) {
  const descriptions = results.flatMap((result) => describeStatement(result) ?? []);
  // With more than one, each says it for itself.
  const [description = "Done"] = descriptions.length > 1 ? [undefined] : descriptions;
  if (error !== undefined) return descriptions.length === 1 ? description : "";
  return `${description} · ${formatDuration(duration)}`;
}

function countRows(count: number) {
  return `${count.toLocaleString("en")} ${count === 1 ? "row" : "rows"}`;
}

function formatDuration(milliseconds: number) {
  if (milliseconds < 1000) return `${Math.max(1, Math.round(milliseconds))} ms`;
  return `${(milliseconds / 1000).toFixed(1)} s`;
}

/** How a value shows, and what it is, for those that do not show like a text. */
export function describeCell(cell: Cell): { text: string; type?: "null" | "number" | "binary" } {
  if (cell === null) return { text: "NULL", type: "null" };
  if (typeof cell === "string") return { text: cell };
  if (typeof cell === "number") return { text: String(cell), type: "number" };
  if ("number" in cell) return { text: cell.number, type: "number" };
  const { binary, size } = cell;
  const isWhole = binary.length === size * 2;
  const bytes = isWhole ? "" : `… (${size.toLocaleString("en")} bytes)`;
  return { text: `x'${binary}'${bytes}`, type: "binary" };
}
