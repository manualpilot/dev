import { Text } from "@mantine/core";
import type { Cell, QueryResult } from "@manualpilot/mp-dev-server/databases";
import { memo } from "react";
import { describeCell, describeStatement } from "./results.ts";

/** What went wrong, if anything, and the rows of each statement. */
export const QueryResults = memo(function QueryResults({ result }: { result: QueryResult }) {
  const { results, error } = result;
  const shown = results.flatMap((result) => {
    const description = describeStatement(result);
    return description === undefined ? [] : [{ result, description }];
  });
  return (
    <div className="database-tables">
      {error !== undefined && (
        <Text size="sm" c="red" role="alert" className="database-error">
          {error}
        </Text>
      )}
      {shown.map(({ result, description }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: They never change places.
        <div key={index}>
          {shown.length > 1 && (
            <Text size="xs" c="dimmed" className="database-caption">
              {description}
            </Text>
          )}
          {"rows" in result && <ResultTable columns={result.columns} rows={result.rows} />}
        </div>
      ))}
    </div>
  );
});

interface ResultTableProps {
  columns: readonly string[];
  rows: readonly (readonly Cell[])[];
}

/** There can be many cells, so these are only the elements themselves. A cell shows all of its text once it is clicked. */
function ResultTable({ columns, rows }: ResultTableProps) {
  return (
    <table className="database-table">
      <thead>
        <tr>
          {columns.map((name, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Two columns can have the same name.
            <th key={index} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Two rows can have the same values.
          <tr key={index}>
            {row.map((cell, index) => {
              const { text, type } = describeCell(cell);
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: It is the column that it is in.
                <td key={index} tabIndex={-1} data-type={type}>
                  {text}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
