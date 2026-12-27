import { expect, test } from "bun:test";
import { TerminalJournal } from "./terminal-journal.ts";

const SIZE = { cols: 80, rows: 24 };
const KILOBYTE = 1024;

function read(journal: TerminalJournal) {
  return journal.read().map(({ size, output }) => ({ size, output: Buffer.from(output).toString() }));
}

test("it has all output, with the sizes that it was for", () => {
  const journal = new TerminalJournal(SIZE);
  expect(read(journal)).toEqual([{ size: SIZE, output: "" }]);
  // Nothing was printed at the first of these.
  journal.resize({ cols: 90, rows: 24 });
  journal.resize({ cols: 100, rows: 24 });
  journal.add(Buffer.from("a"));
  journal.add(Buffer.from("b"));
  journal.resize(SIZE);
  journal.add(Buffer.from("c"));
  expect(read(journal)).toEqual([
    { size: { cols: 100, rows: 24 }, output: "ab" },
    { size: SIZE, output: "c" },
  ]);
});

test("after a lot of output it only has the last lines, which are whole", () => {
  const journal = new TerminalJournal(SIZE);
  const lines = Array.from({ length: 400_000 }, (_, i) => `line ${i}\n`);
  for (let i = 0; i < lines.length; i += 1000) {
    if (i === 100_000) journal.resize({ cols: 100, rows: 24 });
    journal.add(Buffer.from(lines.slice(i, i + 1000).join("")));
  }
  const [part, ...others] = read(journal);
  expect(others).toEqual([]);
  expect(part?.size.cols).toBe(100);
  expect(part?.output.length).toBeWithin(512 * KILOBYTE - 100, 1024 * KILOBYTE);
  expect(part?.output).toStartWith("line ");
  expect(lines.join("")).toEndWith(part?.output ?? "");
});

test("the modes that were set in what is gone still are", () => {
  const journal = new TerminalJournal(SIZE);
  journal.add(Buffer.from("\x1b[?2004h\x1bc\x1b[?1000;1006h\x1b[?1049h\x1b[?25l\x1b[?1000l"));
  for (let i = 0; i < 40; i++) journal.add(Buffer.from(`\x1b[H${"x".repeat(64 * KILOBYTE)}`));
  const output = read(journal)[0]?.output;
  // There are no lines here, so it starts with a sequence.
  expect(output).toStartWith("\x1b[?1006h\x1b[?1049h\x1b[?25l\x1b[?1000l\x1b[Hxxx");
});
