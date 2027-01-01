import { groupObjects } from "./groups.ts";
import type { DatabaseObject, DatabaseSchema } from "./types.ts";

/** The databases that the server has for itself. */
const SYSTEM = "('information_schema', 'mysql', 'performance_schema', 'sys')";

/** The functions that both MySQL and MariaDB have, as they have no list of them that everyone can read. */
const FUNCTIONS = `
  abs acos adddate addtime aes_decrypt aes_encrypt ascii asin atan atan2 avg bin bit_and bit_count bit_length bit_or
  bit_xor cast ceil ceiling char_length coalesce compress concat concat_ws connection_id conv convert convert_tz cos cot
  count crc32 cume_dist curdate curtime database date date_add date_format date_sub datediff day dayname dayofmonth
  dayofweek dayofyear degrees dense_rank elt exp export_set extract extractvalue field find_in_set first_value floor
  format found_rows from_base64 from_days from_unixtime get_lock greatest group_concat hex hour if ifnull inet6_aton
  inet6_ntoa inet_aton inet_ntoa insert instr is_free_lock is_ipv4 is_ipv6 is_used_lock json_array json_array_append
  json_array_insert json_arrayagg json_contains json_contains_path json_depth json_extract json_insert json_keys
  json_length json_merge_patch json_merge_preserve json_object json_objectagg json_overlaps json_pretty json_quote
  json_remove json_replace json_search json_set json_type json_unquote json_valid json_value lag last_day
  last_insert_id last_value lcase lead least left length ln locate log log10 log2 lower lpad ltrim make_set makedate
  maketime max microsecond min minute mod month monthname now nth_value ntile nullif oct octet_length ord
  percent_rank period_add period_diff pi position pow power quarter quote radians rand random_bytes rank regexp_instr
  regexp_replace regexp_substr release_all_locks release_lock repeat replace reverse right round row_count row_number
  rpad rtrim sec_to_time second sha2 sign sin sleep soundex space sqrt std stddev stddev_pop stddev_samp
  str_to_date strcmp subdate substr substring substring_index subtime sum sysdate tan time time_format time_to_sec
  timediff timestamp timestampadd timestampdiff to_base64 to_days to_seconds trim truncate ucase uncompress
  uncompressed_length unhex unix_timestamp updatexml upper user utc_date utc_time utc_timestamp uuid uuid_short values
  var_pop var_samp variance version week weekday weekofyear year yearweek
`;
/** Without an extension, MySQL 9 does not have these anymore. */
const OLD_HASHES = "md5 sha sha1";
const ONLY_MYSQL = "any_value bin_to_uuid regexp_like uuid_to_bin";
const ONLY_MARIADB = "json_detailed json_exists json_query median nvl nvl2 to_char";

/** Reads all that there is to know, with a result for each part. Without a database, this is about all of them. */
export function createSchemaQuery(hasDatabase: boolean) {
  const isShown = (schema: string) => (hasDatabase ? `${schema} = DATABASE()` : `${schema} NOT IN ${SYSTEM}`);
  return `
    SELECT VERSION();
    SELECT schema_name FROM information_schema.schemata
      WHERE ${isShown("schema_name")} ORDER BY LOWER(schema_name), schema_name;
    SELECT table_schema, table_name, table_type FROM information_schema.tables
      WHERE ${isShown("table_schema")} ORDER BY LOWER(table_name), table_name;
    SELECT table_schema, table_name, column_name, column_type, column_key FROM information_schema.columns
      WHERE ${isShown("table_schema")} ORDER BY ordinal_position;
    SELECT DISTINCT table_schema, index_name, table_name FROM information_schema.statistics
      WHERE ${isShown("table_schema")} AND index_name <> 'PRIMARY'
      ORDER BY LOWER(index_name), index_name, table_name;
    SELECT trigger_schema, trigger_name, event_object_table FROM information_schema.triggers
      WHERE ${isShown("trigger_schema")} ORDER BY LOWER(trigger_name), trigger_name;
    SELECT routine_name FROM information_schema.routines
      WHERE routine_schema = DATABASE() AND routine_type = 'FUNCTION';
    SHOW SESSION VARIABLES`;
}

type Rows = readonly (readonly string[])[];

/**
 * Makes the tree from the results of that query. The databases are its schemas, but if there is only one that it is about,
 * that is the data source itself. Every primary key has an index with the same name, so those only show as the key.
 */
export function toSchema(results: readonly Rows[], hasDatabase: boolean): DatabaseSchema {
  const [
    versions,
    schemas = [],
    tables = [],
    columns = [],
    indexes = [],
    triggers = [],
    functions,
    variables,
  ] = results;
  const toKey = (...names: readonly (string | undefined)[]) => JSON.stringify(names);
  const columnsByTable = Map.groupBy(columns, ([schema, table]) => toKey(schema, table));
  const toTable = ([schema, name = "", type = ""]: readonly string[]): DatabaseObject => ({
    type: type.endsWith("VIEW") ? "view" : "table",
    name,
    ...(type === "SEQUENCE" && { detail: "sequence" }),
    children: (columnsByTable.get(toKey(schema, name)) ?? []).map(
      ([, , name = "", detail = "", key]): DatabaseObject => ({
        type: "column",
        name,
        detail,
        ...(key === "PRI" && { isKey: true }),
      }),
    ),
  });
  const toMember = (type: "index" | "trigger") => (row: readonly string[]) => {
    const [, name = "", detail = ""] = row;
    return { type, name, detail };
  };
  const listMembers = (schema: string) => {
    const isInSchema = ([other]: readonly string[]) => other === schema;
    return groupObjects([
      ...tables.filter(isInSchema).map(toTable),
      ...indexes.filter(isInSchema).map(toMember("index")),
      ...triggers.filter(isInSchema).map(toMember("trigger")),
    ]);
  };
  const names = schemas.map(([name = ""]) => name);
  const version = versions?.[0]?.[0] ?? "";
  const isMariaDb = /mariadb/i.test(version);
  const functionNames = [
    FUNCTIONS,
    isMariaDb ? ONLY_MARIADB : ONLY_MYSQL,
    ...(isMariaDb || Number.parseInt(version, 10) < 9 ? [OLD_HASHES] : []),
  ];
  return {
    objects: hasDatabase
      ? names.flatMap(listMembers)
      : names.map((name) => ({ type: "schema", name, children: listMembers(name) })),
    functions: [
      ...functionNames.flatMap((names) => names.trim().split(/\s+/)),
      ...(functions ?? []).map(([name = ""]) => name),
    ].sort(),
    settings: (variables ?? []).map(([name = ""]) => name),
    ...(isMariaDb && { isMariaDb }),
  };
}
