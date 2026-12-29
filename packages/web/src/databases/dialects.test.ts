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
    expect(selectRows(name, DIALECTS.sqlite)).toBe(`SELECT * FROM ${written} LIMIT 100`);
  }
});
