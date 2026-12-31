import { expect, test } from "bun:test";
import { userInfo } from "node:os";
import { parseConnectionUrl, postgres } from "./postgres.ts";

const { username } = userInfo();
const LOCAL = { host: "localhost", port: 5432 };

test.each([
  [
    "postgres://ada:secret@db.example.com:5433/app",
    { host: "db.example.com", port: 5433, user: "ada", password: "secret", database: "app" },
  ],
  ["postgresql://ada@localhost/app", { ...LOCAL, user: "ada", database: "app" }],
  ["postgres://ada@localhost", { ...LOCAL, user: "ada", database: "ada" }],
  ["postgres:///app", { ...LOCAL, user: username, database: "app" }],
  ["postgres://", { ...LOCAL, user: username, database: username }],
  [
    "postgres://a%40b:p%2Fq@[::1]:1/my%20app",
    { host: "::1", port: 1, user: "a@b", password: "p/q", database: "my app" },
  ],
  // These should have been written in another way.
  [
    "postgres://ada:p@s:s/w?o#r%d@localhost/app",
    { ...LOCAL, user: "ada", password: "p@s:s/w?o#r%d", database: "app" },
  ],
  [
    "postgres:///app?host=/run/postgresql&user=x",
    { ...LOCAL, host: "/run/postgresql", user: username, database: "app" },
  ],
  [
    "postgres://%2Frun%2Fpostgresql/app",
    { ...LOCAL, host: "/run/postgresql", user: username, database: "app" },
  ],
  [
    "postgres://ada@localhost/app?schema=public&sslmode=verify-full&channel_binding=require&options=-c%20a%3Db",
    {
      ...{ ...LOCAL, user: "ada", database: "app" },
      ...{ sslMode: "verify-full", channelBinding: "require", settings: "-c a=b" },
    },
  ],
])("the URL %s says where the database is", (url, options) => {
  expect(parseConnectionUrl(url)).toEqual(options as never);
});

test.each(["", "localhost", "mysql://localhost/app", "postgres://a,b/app", "postgres://localhost:x/app"])(
  "this is not a URL for Postgres: '%s'",
  (url) => {
    expect(() => parseConnectionUrl(url)).toThrow("Enter a URL like postgres://");
  },
);

test.each([
  ["brackets", "@[".repeat(50_000)],
  ["parameters and a line break", `${"@?a".repeat(50_000)}\nx`],
])("a long URL with many %s does not take long to read", (_, rest) => {
  const start = performance.now();
  try {
    parseConnectionUrl(`postgres://:${rest}`);
  } catch {}
  expect(performance.now() - start).toBeLessThan(500);
});

test("a parameter that is about the safety of the connection cannot be wrong", () => {
  expect(() => parseConnectionUrl("postgres://localhost/app?sslmode=on")).toThrow(
    "The sslmode cannot be 'on'",
  );
});

test("the password does not show in what describes the database", () => {
  expect(postgres.describe(parseConnectionUrl("postgres://ada:secret@localhost/app"))).toBe(
    "ada@localhost:5432/app",
  );
});
