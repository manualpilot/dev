import { expect, test } from "bun:test";
import { userInfo } from "node:os";
import { mysql, parseMysqlUrl } from "./mysql.ts";

const LOCAL = { host: "localhost", port: 3306, user: "ada", database: "app" };

test.each([
  [
    "mysql://ada:secret@db.example.com:3307/app",
    { host: "db.example.com", port: 3307, user: "ada", password: "secret", database: "app" },
  ],
  ["MariaDB://ada@localhost/app", LOCAL],
  ["mysql://ada@localhost/", { host: "localhost", port: 3306, user: "ada" }],
  ["mysql://", { host: "localhost", port: 3306, user: userInfo().username }],
  // This should have been written in another way.
  ["mysql://ada:p@s:s/w?o#r%d@localhost/app", { ...LOCAL, password: "p@s:s/w?o#r%d" }],
  ["mysql://ada@localhost/app?socket=/run/mysqld/mysqld.sock", { ...LOCAL, host: "/run/mysqld/mysqld.sock" }],
  ["mysql://ada@%2Frun%2Fmysqld.sock/app", { ...LOCAL, host: "/run/mysqld.sock" }],
  [
    "mysql://ada@localhost/app?charset=utf8mb4&ssl-mode=VERIFY_IDENTITY",
    { ...LOCAL, sslMode: "verify-full" },
  ],
  ["mysql://ada@localhost/app?sslMode=verify-ca", { ...LOCAL, sslMode: "verify-ca" }],
  ["mysql://ada@localhost/app?sslmode=disable", { ...LOCAL, sslMode: "disable" }],
  ["mysql://ada@localhost/app?ssl=true", { ...LOCAL, sslMode: "require" }],
  ['mysql://ada@localhost/app?ssl={"rejectUnauthorized":true}', { ...LOCAL, sslMode: "verify-full" }],
  ['mysql://ada@localhost/app?ssl={"rejectUnauthorized":false}', { ...LOCAL, sslMode: "require" }],
  [
    "mysql://ada@localhost/app?allowPublicKeyRetrieval=true",
    { ...LOCAL, allowPublicKeyRetrieval: true as const },
  ],
])("the URL %s says where the server is", (url, options) => {
  expect(parseMysqlUrl(url)).toEqual(options as never);
});

test.each(["", "localhost", "postgres://localhost/app", "mysql://a,b/app", "mysql://localhost:x/app"])(
  "this is not a URL for MySQL: '%s'",
  (url) => {
    expect(() => parseMysqlUrl(url)).toThrow("Enter a URL like mysql://");
  },
);

test.each([
  ["ssl-mode=on", "The ssl-mode cannot be 'on'"],
  ["ssl=Amazon RDS", "The ssl cannot be 'Amazon RDS'"],
  ["ssl=null", "The ssl cannot be 'null'"],
])("a parameter that is about the safety of the connection cannot be wrong: %s", (parameter, message) => {
  expect(() => parseMysqlUrl(`mysql://localhost/app?${parameter}`)).toThrow(message);
});

test("the password does not show in what describes the database", () => {
  const describe = (url: string) => mysql.describe(parseMysqlUrl(url));
  expect(describe("mysql://ada:secret@localhost/app")).toBe("ada@localhost:3306/app");
  expect(describe("mysql://ada:secret@localhost")).toBe("ada@localhost:3306");
});
