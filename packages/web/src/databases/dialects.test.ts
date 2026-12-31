import { expect, test } from "bun:test";
import { DIALECTS, selectRows } from "./dialects.ts";

test("the query for the rows of a table has the name in quotes if it needs them", () => {
  const names = {
    users: "users",
    "placed at": '"placed at"',
    order: '"order"',
    Group: '"Group"',
    'a "b"': '"a ""b"""',
    "2024": '"2024"',
    "": '""',
  };
  for (const [name, written] of Object.entries(names)) {
    expect(selectRows({ name }, DIALECTS.sqlite)).toBe(`SELECT * FROM ${written} LIMIT 100`);
  }
});

test("a name for Postgres also needs quotes if it is not lowercase, and can have a schema", () => {
  const select = (name: string, schema?: string) => selectRows({ name, schema }, DIALECTS.postgres);
  expect(select("users")).toBe("SELECT * FROM users LIMIT 100");
  expect(select("Users")).toBe('SELECT * FROM "Users" LIMIT 100');
  expect(select("user")).toBe('SELECT * FROM "user" LIMIT 100');
  expect(select("orderItems", "sales")).toBe('SELECT * FROM sales."orderItems" LIMIT 100');
  expect(select("orders", "My Sales")).toBe('SELECT * FROM "My Sales".orders LIMIT 100');
});
