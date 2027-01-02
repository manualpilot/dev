import type { DatabaseObject, DatabaseSchema } from "@manualpilot/mp-dev-server/databases";
import { isWord, readName, type SqlToken, tokenizeSql } from "@manualpilot/mp-dev-server/sql-tokens";
import { type Dialect, listWords, quoteName, type TableName, toSqlName } from "./dialects.ts";
import { isTable, needsSchema } from "./object-nodes.ts";

/** Something that can come next in a query. */
export interface Suggestion {
  type:
    | "keyword"
    | "type"
    | "table"
    | "view"
    | "index"
    | "trigger"
    | "column"
    | "function"
    | "setting"
    | "key";
  /** What shows, which is also what is looked for in what was typed. */
  label: string;
  /** What goes in the text, if that is something else. */
  insert?: string;
  /** For a column, the table that has it. */
  detail?: string;
}

export interface Suggestions {
  /** In the order in which they show if they fit equally well. */
  items: Suggestion[];
  /** The part of the text that a suggestion takes the place of. */
  start: number;
  end: number;
  /** Whether only names can come here. Then they are of use before anything is typed. */
  isExpected: boolean;
}

/** A table that a statement is about. */
interface TableReference extends TableName {
  /** What the statement calls it. */
  alias?: string;
  /** Only for one that the statement itself makes, if it names them. */
  columns?: readonly string[];
}

/** An object with the schema that it is in, if its database has those. */
interface PlacedObject {
  object: DatabaseObject;
  schema?: DatabaseObject;
}

/** What comes before the name of a table. */
const BEFORE_TABLE = ["FROM", "JOIN", "INTO", "UPDATE", "TABLE", "REFERENCES"];

/** The words that a list of tables can come after, and those that end one. */
const CLAUSES = [
  ...BEFORE_TABLE,
  ...["SELECT", "WHERE", "ON", "USING", "GROUP", "ORDER", "HAVING", "LIMIT", "SET", "VALUES", "RETURNING"],
];

/** The words that are a value, unlike the other keywords. After a value there can be no other. */
const VALUES = ["NULL", "TRUE", "FALSE", "CURRENT_DATE", "CURRENT_TIME", "CURRENT_TIMESTAMP", "END"];

/** What is typed in one of these is not the name of something in the database. */
const NOT_NAMES: readonly SqlToken["type"][] = ["comment", "string", "number", "variable", "delimiter"];

const NOTHING = { items: [], isExpected: false };

/** Finds what can come next at a place in a query. Without a schema, that is only the language itself. */
export function suggest(
  sql: string,
  offset: number,
  schema: DatabaseSchema | undefined,
  dialect: Dialect,
): Suggestions {
  const words = listWords(dialect);
  const tokens = tokenizeSql(sql, dialect.kind);
  const current = tokens.find(({ start, end }) => start < offset && offset <= end);
  const isQuoted = current?.type === "quoted" && !(offset === current.end && isClosed(current));
  /** What is being typed. */
  const typed = current?.type === "word" || isQuoted ? current : undefined;
  const range = { start: typed?.start ?? offset, end: isQuoted ? (typed?.end ?? offset) : offset };
  if (current && NOT_NAMES.includes(current.type)) return { ...NOTHING, ...range };

  const isName = (token: SqlToken | undefined) =>
    token?.type === "quoted" || (token?.type === "word" && !words.has(token.text.toUpperCase()));

  // The one that it is in. For a statement in a trigger, that is only this part of it.
  const others = tokens.filter((token) => token !== typed && token.type !== "comment");
  const from = others.findLastIndex((token) => isEnd(token) && token.end <= offset) + 1;
  const to = others.findIndex((token) => isEnd(token) && token.start >= offset);
  const statement = others.slice(from, to === -1 ? undefined : to);
  const before = statement.filter(({ end }) => end <= offset);
  const last = before.at(-1);

  const quote = (name: string) => (isQuoted ? quoteName(name, dialect) : toSqlName(name, dialect, words));
  /** The name can have more than one part, with a dot between them. */
  const toItem = (type: Suggestion["type"], name: string | string[], detail?: string): Suggestion => {
    const parts = [name].flat();
    const label = parts.join(".");
    const insert = parts.map(quote).join(".");
    return { type, label, ...(insert !== label && { insert }), ...(detail && { detail }) };
  };
  const toObjectItem = ({ object, schema }: PlacedObject) =>
    toItem(object.type as Suggestion["type"], needsSchema(schema) ? [schema.name, object.name] : object.name);

  const objects = listObjects(schema?.objects ?? []);
  const tables = objects.filter(({ object }) => isTable(object));
  const findTable = (table: TableName) =>
    tables.find(({ object, schema }) => {
      if (!isSameName(object.name, table.name)) return false;
      if (!schema) return true;
      return table.schema === undefined ? !needsSchema(schema) : isSameName(schema.name, table.schema);
    })?.object;
  const madeTables = findMadeTables(statement, isName);
  const references = findReferences(statement, isName);
  const listColumns = (table: TableReference) => {
    const made = table.schema === undefined && madeTables.find(({ name }) => isSameName(name, table.name));
    return made ? (made.columns ?? []) : (findTable(table)?.children ?? []).map((column) => column.name);
  };
  const tableItems = [
    ...madeTables.map(({ name }) => toItem("table", name)),
    ...tables.map(toObjectItem),
    ...dialect.systemTables.map((label) =>
      isQuoted ? toItem("table", label.split(".")) : { type: "table" as const, label },
    ),
  ];
  /** Those of the tables that the statement is about, or of all while it has none. */
  const listColumnItems = () => {
    const all = tables.map(
      ({ object, schema }): TableReference => ({ name: object.name, ...(schema && { schema: schema.name }) }),
    );
    const found = (references.length > 0 ? references : all).flatMap((table) =>
      listColumns(table).map((name) => ({ name, table })),
    );
    const columnsByName = Map.groupBy(found, ({ name }) => name.toLowerCase());
    return [...columnsByName.values()].flatMap((columns) => {
      const [first] = columns;
      if (first && (references.length === 0 || columns.length === 1)) {
        return [toItem("column", first.name, first.table.name)];
      }
      // SQL does not know which one it is for otherwise.
      return columns.map(({ name, table }): Suggestion => {
        const qualifier = table.alias ?? table.name;
        const insert = `${quote(qualifier)}.${quote(name)}`;
        return { type: "column", label: `${qualifier}.${name}`, insert, detail: table.name };
      });
    });
  };
  const names = (items: Suggestion[]) => ({ items, ...range, isExpected: true });

  if (last?.text === ".") {
    const qualifier = readName(before.at(-2) ?? last).toLowerCase();
    const inSchema = tables.filter(({ schema }) => schema && isSameName(schema.name, qualifier));
    const table =
      references.find(({ name, alias }) => isSameName(alias ?? name, qualifier)) ??
      // These are for the row that a statement is about.
      (["new", "old", "excluded"].includes(qualifier) ? references[0] : undefined) ??
      (inSchema.length === 0 && findTable({ name: qualifier }) ? { name: qualifier } : undefined);
    if (table) return names(listColumns(table).map((name) => toItem("column", name, table.name)));
    if (dialect.databases.includes(qualifier)) return names(tableItems);
    return names(inSchema.map(({ object }) => toItem(object.type as "table" | "view", object.name)));
  }
  if (last && before.every((token) => isWord(token, ...dialect.settingWords))) {
    return names((schema?.settings ?? []).map((label) => ({ type: "setting", label })));
  }

  // In "DROP TABLE IF EXISTS" it is still the TABLE that says what comes next.
  const isIfExists = isWord(last, "EXISTS") && isWord(before.at(-2), "IF");
  const leading = isIfExists ? before.at(-3) : last;
  const isMaking = isWord(before[0], "CREATE");
  if (isWord(before[0], "DROP") && isWord(leading, "INDEX", "TRIGGER", "VIEW")) {
    const type = leading?.text.toLowerCase() as "index" | "trigger" | "view";
    return names(objects.filter(({ object }) => object.type === type).map(toObjectItem));
  }
  const isInTables = last?.text === "," && isWord(findClause(before), "FROM", "JOIN");
  if (
    isWord(leading, ...BEFORE_TABLE) ||
    isInTables ||
    ((isMaking || isWord(before[0], "DROP")) && isWord(last, "ON"))
  ) {
    // A new table has a name that is not there yet.
    return isMaking && isWord(leading, "TABLE") ? { ...NOTHING, ...range } : names(tableItems);
  }

  const typeItems = dialect.types.map((label): Suggestion => ({ type: "type", label }));
  if (last?.text === ":" && before.at(-2)?.text === ":") return names(typeItems);
  if (isWord(last, "AS")) {
    const isCast = isWord(before.at(findOpening(before) - 1), "CAST");
    if (isCast) return names(typeItems);
    // Otherwise, this is where something gets a new name.
    if (!isMaking) return { ...NOTHING, ...range };
  }

  // The keywords are written as those that are there already, or else as what is typed.
  const example = before.findLast((token) => isWord(token, ...words))?.text ?? typed?.text ?? "";
  const isLower = /[a-z]/.test(example);
  const keywordItems = dialect.keywords.map(
    (keyword): Suggestion => ({ type: "keyword", label: isLower ? keyword.toLowerCase() : keyword }),
  );
  if (isQuoted) return { items: [...listColumnItems(), ...tableItems], ...range, isExpected: false };
  if (before.length === 0) return { items: keywordItems, ...range, isExpected: false };
  if (isValue(before, isName)) {
    // The columns of a new table have a type.
    return { items: isMaking ? [...typeItems, ...keywordItems] : keywordItems, ...range, isExpected: false };
  }
  return {
    items: [
      ...listColumnItems(),
      ...references.map(({ name, alias }) => toItem("table", alias ?? name, alias && name)),
      ...(references.length === 0 ? tableItems : []),
      ...(schema?.functions ?? []).map((label): Suggestion => ({ type: "function", label })),
      ...keywordItems,
    ],
    ...range,
    isExpected: false,
  };
}

type IsName = (token: SqlToken | undefined) => boolean;

/** The objects in all groups, which can be in schemas. */
function listObjects(objects: readonly DatabaseObject[], schema?: DatabaseObject): PlacedObject[] {
  return objects.flatMap((object) => {
    if (object.type === "schema") return listObjects(object.children ?? [], object);
    if (object.type === "group") return listObjects(object.children ?? [], schema);
    return [{ object, schema }];
  });
}

function isSameName(one: string, other: string) {
  return one.toLowerCase() === other.toLowerCase();
}

/** Whether a statement ends with this. */
function isEnd({ type, text }: SqlToken) {
  return text === ";" || type === "delimiter";
}

function isClosed({ text }: SqlToken) {
  return text.length > 1 && text.endsWith(text[0] === "[" ? "]" : (text[0] ?? ""));
}

/** Finds the last bracket that is still open, or -1. */
function findOpening(tokens: readonly SqlToken[]) {
  let depth = 0;
  return tokens.findLastIndex(({ text }) => {
    if (text === ")") depth++;
    return text === "(" && depth-- === 0;
  });
}

/** Finds the word that starts the part of the statement that comes next, but not one from around the brackets. */
function findClause(tokens: readonly SqlToken[]) {
  let depth = 0;
  return tokens.slice(findOpening(tokens) + 1).findLast((token) => {
    if (token.text === ")") depth++;
    if (token.text === "(") depth--;
    return depth === 0 && isWord(token, ...CLAUSES);
  });
}

/** Whether the last of these ends a value or a name, so that no other can come next. */
function isValue(tokens: readonly SqlToken[], isName: IsName) {
  const [last, previous] = [tokens.at(-1), tokens.at(-2)];
  if (last?.text === "*") {
    return (
      isWord(previous, "SELECT", "DISTINCT", "RETURNING") || [".", ",", "("].includes(previous?.text ?? "")
    );
  }
  if (last && ["string", "number", "variable"].includes(last.type)) return true;
  if (last?.text === ")" || last?.text === "]") return true;
  return isName(last) || isWord(last, ...VALUES);
}

/** Finds the tables that a statement is about, also after the place where it is being typed. */
function findReferences(tokens: readonly SqlToken[], isName: IsName) {
  const references: TableReference[] = [];
  const isMaking = isWord(tokens[0], "CREATE");
  for (const [start, token] of tokens.entries()) {
    if (!isWord(token, ...BEFORE_TABLE) && !(isMaking && isWord(token, "ON"))) continue;
    let index = start + 1;
    while (isName(tokens[index])) {
      // The name of the database or the schema that it is in can come first.
      const schema = tokens[index + 1]?.text === "." ? tokens[index] : undefined;
      if (schema) index += 2;
      const table = tokens[index++];
      if (!table || !isName(table)) break;
      if (isWord(tokens[index], "AS")) index++;
      const alias = tokens[index];
      if (alias && isName(alias)) index++;
      references.push({
        name: readName(table),
        ...(schema && { schema: readName(schema) }),
        ...(alias && isName(alias) && { alias: readName(alias) }),
      });
      if (tokens[index]?.text !== "," || !isWord(token, "FROM", "JOIN")) break;
      index++;
    }
  }
  return references;
}

/** Finds the tables that a statement makes for itself, as in "WITH name (column) AS (SELECT 1)". */
function findMadeTables(tokens: readonly SqlToken[], isName: IsName) {
  if (!tokens.some((token) => isWord(token, "WITH"))) return [];
  return tokens.flatMap((token, index): TableReference[] => {
    if (!isWord(token, "AS")) return [];
    const next = tokens.slice(index + 1).find((other) => !isWord(other, "NOT", "MATERIALIZED"));
    if (next?.text !== "(") return [];
    const hasColumns = tokens[index - 1]?.text === ")";
    const opening = hasColumns ? findOpening(tokens.slice(0, index - 1)) : index;
    const name = tokens[opening - 1];
    if (!name || !isName(name)) return [];
    const columns = tokens
      .slice(opening + 1, index)
      .filter(isName)
      .map(readName);
    return [{ name: readName(name), ...(hasColumns && { columns }) }];
  });
}
