import { extname } from "node:path";
import type { LanguageServerId } from "./types.ts";

/** The names that the language servers have for the languages, by those of the editor. */
const SERVER_LANGUAGES: Readonly<Record<string, string>> = {
  typescript: "typescript",
  tsx: "typescriptreact",
  javascript: "javascript",
  jsx: "javascriptreact",
  python: "python",
  rust: "rust",
};

/** The languages as the editor calls them, by the extensions that it also knows them by. */
export const EXTENSIONS: Readonly<Record<string, string>> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "jsx",
  ".py": "python",
  ".pyi": "python",
  ".rs": "rust",
};

export type LanguageFamily = "typescript" | "python" | "rust";

/** The names of the servers, as they are written. */
export const SERVER_NAMES: Record<LanguageServerId, string> = {
  "typescript-7": "TypeScript 7",
  "typescript-6": "TypeScript 6",
  "typescript-5": "TypeScript 5",
  ty: "ty",
  "rust-analyzer": "rust-analyzer",
};

/** Finds the name that a language server has for the language of a file, which the user can have picked. */
export function findServerLanguage(path: string, picked?: string) {
  const language = picked ?? EXTENSIONS[extname(path).toLowerCase()];
  return language === undefined ? undefined : SERVER_LANGUAGES[language];
}

/** The same server can have several languages. */
export function toFamily(serverLanguage: string): LanguageFamily {
  if (serverLanguage === "python" || serverLanguage === "rust") return serverLanguage;
  return "typescript";
}

export function isInFamily(id: LanguageServerId, family: LanguageFamily) {
  if (family === "typescript") return id.startsWith("typescript-");
  return id === (family === "python" ? "ty" : "rust-analyzer");
}
