import type { DatabaseKind } from "@manualpilot/mp-dev-server/databases";

/** The language of the queries for one kind of database. */
export interface Dialect {
  /** Also the name of the language in the editor. */
  kind: DatabaseKind;
  /** What is suggested, which can be more than one word. */
  keywords: readonly string[];
  /** The other words that have a meaning. Those that are also common names are only above, together with another word. */
  otherWords: readonly string[];
  types: readonly string[];
  /** The tables that every database has, although its schema does not have them. */
  systemTables: readonly string[];
}

const toWords = (text: string) => text.trim().split(/\s+/);
const toLines = (text: string) =>
  text
    .trim()
    .split("\n")
    .map((line) => line.trim());

const SQLITE: Dialect = {
  kind: "sqlite",
  keywords: [
    ...toWords(`
      ALL ANALYZE AND AS ASC AUTOINCREMENT BEGIN BETWEEN CASE CHECK COLLATE COMMIT CONSTRAINT CURRENT_DATE CURRENT_TIME
      CURRENT_TIMESTAMP DEFAULT DESC DISTINCT ELSE END ESCAPE EXCEPT EXISTS EXPLAIN FALSE FROM GLOB HAVING IN INTERSECT
      IS JOIN LIKE LIMIT MATCH MATERIALIZED NOT NULL OFFSET ON OR OVER PRAGMA RECURSIVE REFERENCES REGEXP REINDEX RELEASE
      RETURNING ROLLBACK SAVEPOINT SELECT SET STRICT THEN TRUE UNION UNIQUE UPDATE USING VACUUM VALUES WHEN WHERE WINDOW
      WITH
    `),
    ...toLines(`
      ALTER TABLE
      ADD COLUMN
      ATTACH DATABASE
      CREATE INDEX
      CREATE TABLE
      CREATE TRIGGER
      CREATE UNIQUE INDEX
      CREATE VIEW
      CREATE VIRTUAL TABLE
      CROSS JOIN
      CURRENT ROW
      DELETE FROM
      DETACH DATABASE
      DO NOTHING
      DO UPDATE SET
      DROP COLUMN
      DROP INDEX
      DROP TABLE
      DROP TRIGGER
      DROP VIEW
      EXPLAIN QUERY PLAN
      FOR EACH ROW
      FOREIGN KEY
      FULL JOIN
      GENERATED ALWAYS AS
      GROUP BY
      IF EXISTS
      IF NOT EXISTS
      INNER JOIN
      INSERT INTO
      INSERT OR IGNORE INTO
      INSERT OR REPLACE INTO
      INSTEAD OF
      IS NOT NULL
      IS NULL
      LEFT JOIN
      NATURAL JOIN
      NO ACTION
      NOT NULL
      NULLS FIRST
      NULLS LAST
      ON CONFLICT
      ON DELETE
      ON UPDATE
      ORDER BY
      PARTITION BY
      PRIMARY KEY
      RANGE BETWEEN
      RENAME TO
      RENAME COLUMN
      RIGHT JOIN
      ROWS BETWEEN
      SET NULL
      UNBOUNDED FOLLOWING
      UNBOUNDED PRECEDING
      UNION ALL
      WITHOUT ROWID
    `),
  ],
  otherWords: toWords(`
    ABORT ADD AFTER ALTER ALWAYS ATTACH BEFORE BY CASCADE CAST COLUMN CONFLICT CREATE CROSS DATABASE DEFERRABLE DEFERRED
    DELETE DETACH DO DROP EACH EXCLUDE EXCLUSIVE FAIL FILTER FOLLOWING FOR FOREIGN FULL GENERATED GROUP IF IGNORE IMMEDIATE
    INDEX INDEXED INITIALLY INNER INSERT INSTEAD INTO ISNULL LEFT NATURAL NOTHING NOTNULL NULLS OF ORDER OUTER PARTITION
    PRECEDING PRIMARY RAISE RENAME REPLACE RESTRICT RIGHT TABLE TEMP TEMPORARY TO TRANSACTION TRIGGER UNBOUNDED VIEW
    VIRTUAL WITHOUT
  `),
  types: toWords("ANY BLOB BOOLEAN DATE DATETIME INT INTEGER NUMERIC REAL TEXT VARCHAR"),
  systemTables: ["sqlite_schema"],
};

export const DIALECTS: Readonly<Record<DatabaseKind, Dialect>> = { sqlite: SQLITE };

/** How many rows a query for all of a table asks for. The user can change that in the text. */
const ROW_LIMIT = 100;

/** All words that have a meaning, in uppercase. In a query, other things need quotes if they have such a name. */
export function listWords({ keywords, otherWords }: Dialect) {
  return new Set([...keywords.flatMap(toWords), ...otherWords]);
}

/** Writes a name as it can be in a query, given all words that have a meaning. */
export function toSqlName(name: string, words: ReadonlySet<string>) {
  const isPlain = /^[a-z_][\w$]*$/i.test(name) && !words.has(name.toUpperCase());
  return isPlain ? name : quoteName(name);
}

export function quoteName(name: string) {
  return `"${name.replaceAll('"', '""')}"`;
}

/** Writes the query for the rows of a table or a view. */
export function selectRows(table: string, dialect: Dialect) {
  return `SELECT * FROM ${toSqlName(table, listWords(dialect))} LIMIT ${ROW_LIMIT}`;
}
