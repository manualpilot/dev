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
  /** The names that can be before that of any table. */
  databases: readonly string[];
  /** The words that only the name of a setting comes after, if there is nothing else before that. */
  settingWords: readonly string[];
  /** The names that need no quotes, unless they are a word that has a meaning. */
  plainName: RegExp;
}

/** A table or a view, by its name. */
export interface TableName {
  /** Only if it cannot go without that. */
  schema?: string;
  name: string;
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
  databases: ["main", "temp"],
  settingWords: ["PRAGMA"],
  plainName: /^[a-z_][\w$]*$/i,
};

const POSTGRES: Dialect = {
  kind: "postgres",
  keywords: [
    ...toWords(`
      ALL ANALYZE AND ANY ARRAY AS ASC BEGIN BETWEEN CALL CASCADE CASE CHECK COLLATE COMMIT CONSTRAINT CURRENT_DATE
      CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER DEFAULT DESC DISTINCT DO ELSE END EXCEPT EXISTS EXPLAIN FALSE FILTER FROM
      GRANT HAVING ILIKE IN INTERSECT INTERVAL IS JOIN LATERAL LIKE LIMIT MATERIALIZED NOT NULL OFFSET ON OR OVER RECURSIVE
      REFERENCES REINDEX RESET RETURNING REVOKE ROLLBACK SAVEPOINT SELECT SET SHOW SOME TABLESAMPLE THEN TRUE TRUNCATE
      UNION UNIQUE UPDATE USING VACUUM VALUES WHEN WHERE WINDOW WITH
    `),
    ...toLines(`
      ALTER COLUMN
      ALTER TABLE
      ALTER TYPE
      ADD COLUMN
      ADD CONSTRAINT
      AT TIME ZONE
      COMMENT ON
      CREATE EXTENSION
      CREATE INDEX
      CREATE INDEX CONCURRENTLY
      CREATE MATERIALIZED VIEW
      CREATE OR REPLACE FUNCTION
      CREATE OR REPLACE VIEW
      CREATE SCHEMA
      CREATE TABLE
      CREATE TEMPORARY TABLE
      CREATE TRIGGER
      CREATE TYPE
      CREATE UNIQUE INDEX
      CREATE VIEW
      CROSS JOIN
      CURRENT ROW
      DELETE FROM
      DISTINCT ON
      DO NOTHING
      DO UPDATE SET
      DROP COLUMN
      DROP CONSTRAINT
      DROP FUNCTION
      DROP INDEX
      DROP MATERIALIZED VIEW
      DROP SCHEMA
      DROP TABLE
      DROP TRIGGER
      DROP TYPE
      DROP VIEW
      EXECUTE FUNCTION
      EXPLAIN ANALYZE
      FOR EACH ROW
      FOR UPDATE
      FOREIGN KEY
      FULL JOIN
      GENERATED ALWAYS AS
      GENERATED ALWAYS AS IDENTITY
      GROUP BY
      IF EXISTS
      IF NOT EXISTS
      INNER JOIN
      INSERT INTO
      IS DISTINCT FROM
      IS NOT NULL
      IS NULL
      LEFT JOIN
      MERGE INTO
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
      REFRESH MATERIALIZED VIEW
      RENAME TO
      RENAME COLUMN
      RIGHT JOIN
      ROWS BETWEEN
      SET NOT NULL
      SET NULL
      SKIP LOCKED
      UNBOUNDED FOLLOWING
      UNBOUNDED PRECEDING
      UNION ALL
      WITH ORDINALITY
      WITHIN GROUP
    `),
  ],
  otherWords: toWords(`
    ABORT ADD AFTER ALTER ALWAYS ANALYSE ASYMMETRIC AUTHORIZATION BEFORE BINARY BOTH BY CAST COALESCE COLLATION COLUMN
    CONCURRENTLY CONFLICT COPY CREATE CROSS CURRENT_CATALOG CURRENT_ROLE CURRENT_SCHEMA DATABASE DEALLOCATE DEFERRABLE
    DEFERRED DELETE DROP EACH EXCLUDE EXECUTE EXTENSION EXTRACT FETCH FOLLOWING FOR FOREIGN FREEZE FULL FUNCTION GENERATED
    GREATEST GROUP GROUPING IDENTITY IF IMMUTABLE INDEX INITIALLY INNER INSERT INSTEAD INTO ISNULL LANGUAGE LEADING LEAST
    LEFT LISTEN LOCALTIME LOCALTIMESTAMP LOCK MATCHED MERGE NATURAL NOTHING NOTIFY NOTNULL NULLIF NULLS OF ONLY ORDER
    OUTER OVERLAPS OWNER PARTITION PLACING PRECEDING PREPARE PRIMARY PROCEDURE REFRESH RENAME REPLACE RESTRICT RETURNS
    RIGHT ROLLUP SCHEMA SECURITY SEQUENCE SESSION_USER SIMILAR STABLE START SYMMETRIC SYSTEM_USER TABLE TEMP TEMPORARY TO
    TRAILING TRANSACTION TRIGGER UNBOUNDED UNLOGGED USER VARIADIC VERBOSE VIEW VOLATILE WITHIN WITHOUT
  `),
  types: toWords(`
    bigint bigserial boolean bytea char cidr date float4 float8 inet int int2 int4 int8 integer json jsonb numeric real
    serial smallint text time timestamp timestamptz timetz tsvector uuid varchar xml
  `),
  systemTables: toWords(`
    pg_class pg_database pg_extension pg_indexes pg_locks pg_roles pg_settings pg_stat_activity pg_stat_user_indexes
    pg_stat_user_tables pg_tables pg_views
  `),
  databases: ["pg_catalog"],
  settingWords: ["SET", "SHOW", "RESET", "LOCAL", "SESSION"],
  // It makes other names lowercase unless they have quotes.
  plainName: /^[a-z_][a-z0-9_$]*$/,
};

export const DIALECTS: Readonly<Record<DatabaseKind, Dialect>> = { sqlite: SQLITE, postgres: POSTGRES };

/** How many rows a query for all of a table asks for. The user can change that in the text. */
const ROW_LIMIT = 100;

/** All words that have a meaning, in uppercase. In a query, other things need quotes if they have such a name. */
export function listWords({ keywords, otherWords }: Dialect) {
  return new Set([...keywords.flatMap(toWords), ...otherWords]);
}

/** Writes a name as it can be in a query, given all words that have a meaning. */
export function toSqlName(name: string, { plainName }: Dialect, words: ReadonlySet<string>) {
  return plainName.test(name) && !words.has(name.toUpperCase()) ? name : quoteName(name);
}

export function quoteName(name: string) {
  return `"${name.replaceAll('"', '""')}"`;
}

/** Writes the query for the rows of a table or a view. */
export function selectRows({ schema, name }: TableName, dialect: Dialect) {
  const words = listWords(dialect);
  const names = schema === undefined ? [name] : [schema, name];
  return `SELECT * FROM ${names.map((name) => toSqlName(name, dialect, words)).join(".")} LIMIT ${ROW_LIMIT}`;
}
