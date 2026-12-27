import { expect, test } from "bun:test";
import { CursorDefault } from "./cursor.ts";

const BAR = "\x1b[5 q";

const create = () => new CursorDefault({ style: "bar", isBlinking: true });

test.each([
  ["block", true, 1],
  ["block", false, 2],
  ["underline", true, 3],
  ["underline", false, 4],
  ["bar", true, 5],
  ["bar", false, 6],
] as const)("a %s that blinks: %j", (style, isBlinking, number) => {
  expect(new CursorDefault(undefined).set({ style, isBlinking })).toBe(`\x1b[${number} q`);
});

test.each(["\x1bc", "\x1b[0 q", "\x1b[ q", "\x1b[?12l", "\x1b[?12;25h"])(
  "the cursor of the user is back after %j",
  (reset) => {
    expect(create().addTo(`a${reset}b`)).toBe(`a${reset}${BAR}b`);
  },
);

test.each(["text", "\x1b[?25l", "\x1b[?1;1012h", "\x1b[0m", "\x1b[2 q"])("%j stays as it is", (output) => {
  expect(create().addTo(output)).toBe(output);
});

test("a program keeps the cursor that it picks until it resets that", () => {
  const cursor = create();
  cursor.addTo("\x1b[2 q");
  expect(cursor.addTo("\x1b[?12l")).toBe("\x1b[?12l");
  expect(cursor.set({ style: "underline", isBlinking: false })).toBe("");
  expect(cursor.addTo("\x1b[0 q")).toBe("\x1b[0 q\x1b[4 q");
});

test("a reset can be cut in two anywhere", () => {
  for (const reset of ["\x1bc", "\x1b[0 q", "\x1b[?12l"]) {
    for (let index = 1; index < reset.length; index++) {
      const cursor = create();
      const output = cursor.addTo(`a${reset.slice(0, index)}`) + cursor.addTo(`${reset.slice(index)}b`);
      expect(output).toBe(`a${reset}${BAR}b`);
    }
  }
});

test("nothing is added while the preferences are not known", () => {
  expect(new CursorDefault(undefined).addTo("\x1bc\x1b[0 q")).toBe("\x1bc\x1b[0 q");
});
