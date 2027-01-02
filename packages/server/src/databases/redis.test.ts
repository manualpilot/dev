import { expect, test } from "bun:test";
import { parseRedisUrl, redis } from "./redis.ts";

const LOCAL = { host: "localhost", port: 6379, database: 0 };

test.each([
  [
    "redis://ada:secret@db.example.com:6380/2",
    { host: "db.example.com", port: 6380, user: "ada", password: "secret", database: 2 },
  ],
  ["redis://", LOCAL],
  ["Valkey://localhost/", LOCAL],
  ["redis://:secret@localhost", { ...LOCAL, password: "secret" }],
  ["redis://localhost?db=3&protocol=3", { ...LOCAL, database: 3 }],
  ["redis://[::1]:6380", { ...LOCAL, host: "::1", port: 6380 }],
  // This should have been written in another way.
  ["redis://:p@s:s/w?o#r%d@localhost/1", { ...LOCAL, password: "p@s:s/w?o#r%d", database: 1 }],
  ["rediss://localhost", { ...LOCAL, sslMode: "verify-full" }],
  ["valkeys://localhost?ssl_cert_reqs=required", { ...LOCAL, sslMode: "verify-full" }],
  ["rediss://localhost/1?ssl_cert_reqs=CERT_NONE", { ...LOCAL, database: 1, sslMode: "require" }],
  ["redis+unix:///run/redis/redis.sock?db=2", { ...LOCAL, host: "/run/redis/redis.sock", database: 2 }],
  ["unix://ada:secret@/run/a.sock", { ...LOCAL, host: "/run/a.sock", user: "ada", password: "secret" }],
  ["redis://%2Frun%2Fredis.sock/1", { ...LOCAL, host: "/run/redis.sock", database: 1 }],
])("the URL %s says where the server is", (url, options) => {
  expect(parseRedisUrl(url)).toEqual(options as never);
});

test.each([
  "",
  "localhost",
  "postgres://localhost/app",
  "redis://a,b",
  "redis://localhost:x",
  "redis://a/app",
])("this is not a URL for Redis: '%s'", (url) => {
  expect(() => parseRedisUrl(url)).toThrow("Enter a URL like redis://");
});

test("what is about the safety of the connection cannot be wrong", () => {
  const url = "rediss://localhost?ssl_cert_reqs=optional";
  expect(() => parseRedisUrl(url)).toThrow("The ssl_cert_reqs cannot be 'optional'");
});

test("the password does not show in what describes the database, and only another database has its number", () => {
  const options = parseRedisUrl("redis://ada:secret@localhost/2");
  expect([redis.name(options), redis.describe(options)]).toEqual(["localhost/2", "ada@localhost:6379/2"]);
  const main = parseRedisUrl("redis://:secret@localhost");
  expect([redis.name(main), redis.describe(main)]).toEqual(["localhost", "localhost:6379/0"]);
});
