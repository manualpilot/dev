import { isUtf8 } from "node:buffer";

/** What can come after a backslash, with what it stands for. Any other character stands for itself. */
const ESCAPED: Readonly<Record<string, string>> = { n: "\n", r: "\r", t: "\t", b: "\b", a: "\x07" };
const ESCAPES = new Map([
  ...Object.entries(ESCAPED).map(([letter, character]) => [character, `\\${letter}`] as const),
  ...['"', "\\"].map((character) => [character, `\\${character}`] as const),
]);

const ARGUMENT = /^(?<plain>[^"']*)(?:"(?<double>(?:\\[\s\S]|[^"\\])*)"|'(?<single>(?:\\'|(?!\\')[^'])*)')?$/;
const ESCAPE = /\\(?:x(?<hex>[0-9a-f]{2})|(?<other>[\s\S]))/gi;

/** Reads an argument as redis-cli does. Returns undefined if its quotes do not fit together. */
export function readArgument(text: string): Buffer | undefined {
  const groups = ARGUMENT.exec(text)?.groups;
  if (!groups) return;
  const { plain = "", double = "", single = "" } = groups;
  const parts = [Buffer.from(plain + single.replaceAll("\\'", "'"))];
  let end = 0;
  for (const { 0: found, index, groups: { hex, other = "" } = {} } of double.matchAll(ESCAPE)) {
    parts.push(Buffer.from(double.slice(end, index)));
    parts.push(hex === undefined ? Buffer.from(ESCAPED[other] ?? other) : Buffer.from(hex, "hex"));
    end = index + found.length;
  }
  return Buffer.concat([...parts, Buffer.from(double.slice(end))]);
}

/** Writes bytes as they can be between double quotes in a command. Most texts stay as they are. */
export function escapeBytes(bytes: Buffer) {
  const encoding = isUtf8(bytes) ? "utf8" : "latin1";
  const special = encoding === "utf8" ? /["\\\p{Cc}]/gu : /["\\\p{Cc}\x80-\xff]/gu;
  return bytes
    .toString(encoding)
    .replace(
      special,
      (character) =>
        ESCAPES.get(character) ?? Buffer.from(character, encoding).toString("hex").replace(/../g, "\\x$&"),
    );
}
