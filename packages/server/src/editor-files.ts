import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { grammars } from "tm-grammars";

/**
 * The grammars that the editor can color code with, as JSON, by the name of the file. This is for use as a macro, which
 * runs when the server is built, as the executable has no node_modules.
 */
export function collectGrammars(): Record<string, string> {
  const directory = join(dirname(Bun.resolveSync("tm-grammars/package.json", import.meta.dir)), "grammars");
  const files = readdirSync(directory);
  return Object.fromEntries(files.map((file) => [file, readFileSync(join(directory, file), "utf8")]));
}

/** The names of the languages that there is a grammar for, as they are written, by the ones that the editor uses. */
export function collectLanguageNames(): Record<string, string> {
  return Object.fromEntries(grammars.map(({ name, displayName }) => [name, displayName]));
}

/** The version of the grammars, for use as a macro too. */
export function readGrammarsVersion(): string {
  const manifest = Bun.resolveSync("tm-grammars/package.json", import.meta.dir);
  return JSON.parse(readFileSync(manifest, "utf8")).version;
}
