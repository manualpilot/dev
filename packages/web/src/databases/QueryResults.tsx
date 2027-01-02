import { Text } from "@mantine/core";
import type { Cell, DatabaseTable, QueryResult } from "@manualpilot/mp-dev-server/databases";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { describeCell, describeStatement } from "./results.ts";

/** How many keys come and go together while the results scroll. */
const CHUNK_SIZE = 100;

/** In pixels. What a key takes up until it is known. */
const ROW_HEIGHT = 24;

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
          {shown.length > 1 && <Caption text={description} />}
          {"rows" in result &&
            (result.values ? (
              <KeyTable columns={result.columns} rows={result.rows} values={result.values} />
            ) : (
              <ResultTable columns={result.columns} rows={result.rows} />
            ))}
        </div>
      ))}
    </div>
  );
});

function Caption({ text }: { text: string }) {
  return (
    <Text size="xs" c="dimmed" className="database-caption">
      {text}
    </Text>
  );
}

interface ResultTableProps {
  columns: readonly string[];
  rows: readonly (readonly Cell[])[];
}

/** There can be many cells, so these are only the elements themselves. A cell shows all of its text once it is clicked. */
function ResultTable({ columns, rows }: ResultTableProps) {
  return (
    <table className="database-table">
      <TableHead columns={columns} />
      <tbody>
        {rows.map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Two rows can have the same values.
          <tr key={index}>
            <Cells row={row} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TableHead({ columns }: { columns: readonly string[] }) {
  return (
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
  );
}

function Cells({ row }: { row: readonly Cell[] }) {
  return row.map((cell, index) => {
    const { text, type } = describeCell(cell);
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: It is the column that it is in.
      <td key={index} tabIndex={-1} data-type={type}>
        {text}
      </td>
    );
  });
}

type KeyValue = Cell | DatabaseTable;

interface KeyRows {
  rows: readonly (readonly Cell[])[];
  /** What each of the keys in the rows has. */
  values: readonly KeyValue[];
}

/**
 * A list of keys, each with what it has next to it. There can be thousands, with a table in each of them, so only those
 * that are near are there.
 */
function KeyTable({ columns, rows, values }: KeyRows & { columns: readonly string[] }) {
  const chunks = useMemo(
    () =>
      Array.from({ length: Math.ceil(rows.length / CHUNK_SIZE) }, (_, index): KeyRows => {
        const [start, end] = [index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE];
        return { rows: rows.slice(start, end), values: values.slice(start, end) };
      }),
    [rows, values],
  );
  // The column has the same width whichever keys are there.
  const length = useMemo(
    () => rows.reduce((length, [key = null]) => Math.max(length, describeCell(key).text.length), 0),
    [rows],
  );
  return (
    <table className="database-table database-keys">
      <colgroup>
        <col style={{ width: `min(${length}ch + 17px, 22.5rem, 50cqw)` }} />
        <col />
      </colgroup>
      <TableHead columns={[...columns, "value"]} />
      {chunks.map((chunk, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: They never change places.
        <KeyChunk key={index} {...chunk} isFirst={index === 0} />
      ))}
    </table>
  );
}

const KeyChunk = memo(function KeyChunk({ rows, values, isFirst }: KeyRows & { isFirst: boolean }) {
  const ref = useRef<HTMLTableSectionElement>(null);
  // That of the space in the place of the rows while these are not near.
  const [height, setHeight] = useState(isFirst ? undefined : rows.length * ROW_HEIGHT);
  useEffect(() => {
    const body = ref.current;
    if (!body) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (entry) setHeight(entry.isIntersecting ? undefined : entry.boundingClientRect.height);
      },
      { root: body.closest(".database-tables"), rootMargin: "1000px" },
    );
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  return (
    <tbody ref={ref}>
      {height === undefined ? (
        rows.map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: A scan can have the same key twice.
          <KeyRow key={index} row={row} value={values[index] ?? null} />
        ))
      ) : (
        <tr aria-hidden>
          <td colSpan={2} style={{ height }} />
        </tr>
      )}
    </tbody>
  );
});

function KeyRow({ row, value }: { row: readonly Cell[]; value: KeyValue }) {
  const isTable = value !== null && typeof value === "object" && "rows" in value;
  const { text, type } = isTable ? {} : describeCell(value);
  return (
    <tr>
      <Cells row={row} />
      <td data-type={type}>
        <div className="database-value">{isTable ? <ValueTable table={value} /> : text}</div>
      </td>
    </tr>
  );
}

function ValueTable({ table }: { table: DatabaseTable }) {
  const { columns, rows, hasMore } = table;
  return (
    <>
      {/* One column needs no name. */}
      <ResultTable columns={columns.length > 1 ? columns : []} rows={rows} />
      {hasMore && <Caption text={describeStatement(table) ?? ""} />}
    </>
  );
}
