import { groupObjects } from "./groups.ts";
import type { DatabaseObject, DatabaseSchema } from "./types.ts";

/** What SCHEMA_QUERY returns. A list is null if there is nothing in it. */
interface Catalog {
  schemas: { id: string; name: string; isDefault: boolean }[] | null;
  relations:
    | {
        schema: string;
        name: string;
        /** As in pg_class. */
        kind: string;
        /** Only for an index, the table that it is for. */
        table: string | null;
        columns: { name: string; type: string; isKey: boolean }[] | null;
      }[]
    | null;
  triggers: { schema: string; name: string; table: string }[] | null;
  functions: string[] | null;
  settings: string[] | null;
}

/**
 * Reads all that there is to know at once, as one value in JSON. What Postgres keeps for itself is left out, also the
 * functions that are only there for types, operators, indexes and aggregates.
 */
export const SCHEMA_QUERY = `
WITH schemas AS (
  SELECT oid, nspname AS name FROM pg_namespace
  WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' AND has_schema_privilege(oid, 'USAGE')
), relations AS (
  SELECT c.oid, relnamespace AS schema, relname AS name, relkind AS kind
  FROM pg_class c JOIN schemas ON schemas.oid = relnamespace
  WHERE relkind IN ('r', 'p', 'f', 'v', 'm', 'i', 'I')
), internals AS (
  SELECT amproc::oid AS oid FROM pg_amproc
  UNION SELECT unnest(ARRAY[aggtransfn, aggfinalfn, aggcombinefn, aggserialfn, aggdeserialfn, aggmtransfn, aggminvtransfn,
    aggmfinalfn]::oid[]) FROM pg_aggregate
)
SELECT json_build_object(
  'schemas', (
    SELECT json_agg(json_build_object(
      'id', oid, 'name', name, 'isDefault', name = ANY (current_schemas(false))
    ) ORDER BY lower(name::text), name) FROM schemas
  ),
  'relations', (
    SELECT json_agg(json_build_object(
      'schema', schema, 'name', name, 'kind', kind,
      'table', (
        SELECT relname FROM pg_index JOIN pg_class ON pg_class.oid = indrelid WHERE indexrelid = relations.oid
      ),
      'columns', (
        SELECT json_agg(json_build_object(
          'name', attname, 'type', format_type(atttypid, atttypmod), 'isKey', coalesce(attnum = ANY (indkey), false)
        ) ORDER BY attnum)
        FROM pg_attribute LEFT JOIN pg_index ON indrelid = attrelid AND indisprimary
        WHERE attrelid = relations.oid AND attnum > 0 AND NOT attisdropped AND kind NOT IN ('i', 'I')
      )
    ) ORDER BY lower(name::text), name) FROM relations
  ),
  'triggers', (
    SELECT json_agg(json_build_object('schema', schema, 'name', tgname, 'table', name) ORDER BY lower(tgname::text), name)
    FROM pg_trigger JOIN relations ON relations.oid = tgrelid WHERE NOT tgisinternal
  ),
  'functions', (
    SELECT json_agg(DISTINCT proname ORDER BY proname) FROM pg_proc
    WHERE prokind <> 'p' AND pg_function_is_visible(oid) AND proname ~ '^[a-z]\\w*$' AND proname !~ '^binary_upgrade_'
      AND NOT EXISTS (
        SELECT 1 FROM pg_type WHERE typtype = 'p' AND typname !~ '^any' AND typname NOT IN ('record', 'void')
          AND (pg_type.oid = prorettype OR pg_type.oid = ANY (proargtypes::oid[]))
      )
      AND (oid >= 16384 OR oid NOT IN (SELECT oid FROM internals))
      AND coalesce(obj_description(oid, 'pg_proc'), '') !~ '^(implementation of .* operator|I/O|internal)'
  ),
  'settings', (SELECT json_agg(name ORDER BY name) FROM pg_settings)
)`;

const TYPES: Readonly<Record<string, DatabaseObject["type"]>> = {
  r: "table",
  p: "table",
  f: "table",
  v: "view",
  m: "view",
  i: "index",
  I: "index",
};

/** What to say about a table or a view that is not like most of them. */
const DETAILS: Readonly<Record<string, string>> = { f: "foreign", m: "materialized" };

/** Makes the tree from what SCHEMA_QUERY returns. The schemas are always there, also if there is only one. */
export function toSchema({ schemas, relations, triggers, functions, settings }: Catalog): DatabaseSchema {
  const toRelation = ({ name, kind, table, columns }: NonNullable<Catalog["relations"]>[number]) => {
    const type = TYPES[kind] ?? "table";
    if (type === "index") return { type, name, ...(table !== null && { detail: table }) };
    const children = columns?.map(
      ({ name, type, isKey }): DatabaseObject => ({
        type: "column",
        name,
        detail: shortenType(type),
        ...(isKey && { isKey }),
      }),
    );
    return { type, name, ...(DETAILS[kind] && { detail: DETAILS[kind] }), children: children ?? [] };
  };
  const objects = schemas?.map(({ id, name, isDefault }): DatabaseObject => {
    const members = [
      ...(relations ?? []).filter(({ schema }) => schema === id).map(toRelation),
      ...(triggers ?? [])
        .filter(({ schema }) => schema === id)
        .map(({ name, table }): DatabaseObject => ({ type: "trigger", name, detail: table })),
    ];
    return { type: "schema", name, ...(isDefault && { isDefault }), children: groupObjects(members) };
  });
  return { objects: objects ?? [], functions: functions ?? [], settings: settings ?? [] };
}

/** Writes a type with the short name that Postgres also has for it, as there is not much room. */
function shortenType(type: string) {
  return type
    .replace(/^character varying/, "varchar")
    .replace(/^(time(?:stamp)?)(\(\d\))? with time zone/, "$1tz$2")
    .replace(/ without time zone/, "");
}
