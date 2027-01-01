import type { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { Elysia, type Static, t } from "elysia";
import { expandHome, findPathError } from "./directories.ts";
import { findToolchainError } from "./language-servers/rust.ts";

/** All preferences, with their values. */
export interface Preferences {
  /** The directory that new worktrees go in, as an absolute path. */
  "git.defaultWorktreePath": string;
  /** How the cursor looks, unless a program picks another one. */
  "terminal.cursorStyle": Static<typeof CURSOR_STYLE>;
  "terminal.cursorBlink": boolean;
  /** How it looks while the terminal does not have the focus, whatever a program picks. It does not blink then. */
  "terminal.unfocusedCursorStyle": Static<typeof UNFOCUSED_CURSOR_STYLE>;
  /** Whether text goes on the clipboard as soon as it is selected, and not only with a key. */
  "terminal.copyOnSelect": boolean;
  /** Which spaces and tabs the editor shows. */
  "editor.renderWhitespace": Static<typeof RENDER_WHITESPACE>;
  /** Where the editor wraps lines: at its own width, at the column below, or at the first of both ("bounded"). */
  "editor.wordWrap": Static<typeof WORD_WRAP>;
  "editor.wordWrapColumn": Static<typeof WORD_WRAP_COLUMN>;
  "font.ui": Static<typeof UI_FONT>;
  "font.editor": Static<typeof MONOSPACE_FONT>;
  "font.terminal": Static<typeof MONOSPACE_FONT>;
  /** In pixels. That of the interface is for most of its text, and all else there grows along with it. */
  "fontSize.ui": Static<typeof UI_FONT_SIZE>;
  "fontSize.editor": Static<typeof MONOSPACE_FONT_SIZE>;
  "fontSize.terminal": Static<typeof MONOSPACE_FONT_SIZE>;
  /** For text that is not bold. */
  "fontWeight.ui": Static<typeof FONT_WEIGHT>;
  "fontWeight.editor": Static<typeof FONT_WEIGHT>;
  "fontWeight.terminal": Static<typeof FONT_WEIGHT>;
  /** Where Rust is, as an absolute path: the directory of rustup, or that of a toolchain. "" is for the usual places. */
  "rust.toolchain": string;
}

const CURSOR_STYLE = t.Union([t.Literal("block"), t.Literal("bar"), t.Literal("underline")]);
const UNFOCUSED_CURSOR_STYLE = t.Union([CURSOR_STYLE, t.Literal("outline")]);
/** The editor has the same names for these, and for how it wraps lines. */
const RENDER_WHITESPACE = t.Union([
  t.Literal("none"),
  t.Literal("boundary"),
  t.Literal("selection"),
  t.Literal("trailing"),
  t.Literal("all"),
]);
const WORD_WRAP = t.Union([
  t.Literal("off"),
  t.Literal("on"),
  t.Literal("wordWrapColumn"),
  t.Literal("bounded"),
]);
const WORD_WRAP_COLUMN = t.Integer({ minimum: 1, maximum: 1000 });
/** These have a variant for the interface and a monospace one. */
const UI_FONT = t.Union([t.Literal("roboto"), t.Literal("ibm-plex"), t.Literal("fira"), t.Literal("noto")]);
const MONOSPACE_FONT = t.Union([UI_FONT, t.Literal("jetbrains-mono"), t.Literal("cascadia-code")]);
/** With a larger one, the interface does not fit in a small window anymore. */
const UI_FONT_SIZE = t.Integer({ minimum: 10, maximum: 20 });
const MONOSPACE_FONT_SIZE = t.Integer({ minimum: 8, maximum: 32 });
/** As in CSS. All fonts have a file for each of these. */
const FONT_WEIGHT = t.Union([t.Literal("400"), t.Literal("500"), t.Literal("600"), t.Literal("700")]);

/** Keeps the preferences in the database. One that is not there yet gets its default value now. */
export function openPreferences(db: Database) {
  const add = db.query<null, [{ key: string; value: string }]>(
    "INSERT INTO preferences (key, value) VALUES ($key, $value) ON CONFLICT (key) DO NOTHING",
  );
  const list = db.query<{ key: string; value: string }, []>("SELECT key, value FROM preferences");
  const update = db.query<null, [{ key: string; value: string }]>(
    "UPDATE preferences SET value = $value WHERE key = $key",
  );

  const defaults: Preferences = {
    "git.defaultWorktreePath": join(getConfigDirectory(), "worktrees"),
    "terminal.cursorStyle": "bar",
    "terminal.cursorBlink": true,
    "terminal.unfocusedCursorStyle": "bar",
    "terminal.copyOnSelect": false,
    "editor.renderWhitespace": "all",
    "editor.wordWrap": "on",
    "editor.wordWrapColumn": 80,
    "font.ui": "roboto",
    "font.editor": "jetbrains-mono",
    "font.terminal": "jetbrains-mono",
    "fontSize.ui": 14,
    "fontSize.editor": 14,
    "fontSize.terminal": 14,
    "fontWeight.ui": "400",
    "fontWeight.editor": "400",
    "fontWeight.terminal": "400",
    "rust.toolchain": "",
  };
  for (const [key, value] of Object.entries(defaults)) add.run({ key, value: String(value) });

  return {
    defaults,
    get: (): Preferences => {
      const saved = Object.fromEntries(list.all().map(({ key, value }) => [key, value]));
      // The database only has text.
      return {
        ...defaults,
        ...saved,
        "terminal.cursorBlink": saved["terminal.cursorBlink"] === "true",
        "terminal.copyOnSelect": saved["terminal.copyOnSelect"] === "true",
        "editor.wordWrapColumn": Number(saved["editor.wordWrapColumn"]),
        "fontSize.ui": Number(saved["fontSize.ui"]),
        "fontSize.editor": Number(saved["fontSize.editor"]),
        "fontSize.terminal": Number(saved["fontSize.terminal"]),
      };
    },
    set: <Key extends keyof Preferences>(key: Key, value: Preferences[Key]) =>
      void update.run({ key, value: String(value) }),
  };
}

/** The API for the preferences, under /preferences. The function is for when there is another toolchain for Rust. */
export function createPreferencesApi(
  preferences: ReturnType<typeof openPreferences>,
  onToolchain: () => Promise<void>,
) {
  return (
    new Elysia({ prefix: "/preferences" })
      .get("/", () => preferences.get())
      .get("/defaults", () => preferences.defaults)
      // The directory does not have to exist, as Git makes it along with the first worktree.
      .put(
        "/git.defaultWorktreePath",
        ({ body, status }) => {
          const path = expandHome(body.value);
          const error = findPathError(path);
          if (error) return status(400, { error });
          preferences.set("git.defaultWorktreePath", resolve(path));
          return preferences.get();
        },
        { body: t.Object({ value: t.String() }) },
      )
      .put(
        "/terminal.cursorStyle",
        ({ body }) => {
          preferences.set("terminal.cursorStyle", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: CURSOR_STYLE }) },
      )
      .put(
        "/terminal.cursorBlink",
        ({ body }) => {
          preferences.set("terminal.cursorBlink", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: t.Boolean() }) },
      )
      .put(
        "/terminal.unfocusedCursorStyle",
        ({ body }) => {
          preferences.set("terminal.unfocusedCursorStyle", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: UNFOCUSED_CURSOR_STYLE }) },
      )
      .put(
        "/terminal.copyOnSelect",
        ({ body }) => {
          preferences.set("terminal.copyOnSelect", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: t.Boolean() }) },
      )
      .put(
        "/editor.renderWhitespace",
        ({ body }) => {
          preferences.set("editor.renderWhitespace", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: RENDER_WHITESPACE }) },
      )
      .put(
        "/editor.wordWrap",
        ({ body }) => {
          preferences.set("editor.wordWrap", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: WORD_WRAP }) },
      )
      .put(
        "/editor.wordWrapColumn",
        ({ body }) => {
          preferences.set("editor.wordWrapColumn", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: WORD_WRAP_COLUMN }) },
      )
      .put(
        "/font.ui",
        ({ body }) => {
          preferences.set("font.ui", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: UI_FONT }) },
      )
      .put(
        "/font.editor",
        ({ body }) => {
          preferences.set("font.editor", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: MONOSPACE_FONT }) },
      )
      .put(
        "/font.terminal",
        ({ body }) => {
          preferences.set("font.terminal", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: MONOSPACE_FONT }) },
      )
      .put(
        "/fontSize.ui",
        ({ body }) => {
          preferences.set("fontSize.ui", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: UI_FONT_SIZE }) },
      )
      .put(
        "/fontSize.editor",
        ({ body }) => {
          preferences.set("fontSize.editor", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: MONOSPACE_FONT_SIZE }) },
      )
      .put(
        "/fontSize.terminal",
        ({ body }) => {
          preferences.set("fontSize.terminal", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: MONOSPACE_FONT_SIZE }) },
      )
      .put(
        "/fontWeight.ui",
        ({ body }) => {
          preferences.set("fontWeight.ui", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: FONT_WEIGHT }) },
      )
      .put(
        "/fontWeight.editor",
        ({ body }) => {
          preferences.set("fontWeight.editor", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: FONT_WEIGHT }) },
      )
      .put(
        "/fontWeight.terminal",
        ({ body }) => {
          preferences.set("fontWeight.terminal", body.value);
          return preferences.get();
        },
        { body: t.Object({ value: FONT_WEIGHT }) },
      )
      .put(
        "/rust.toolchain",
        async ({ body, status }) => {
          const path = body.value && resolve(expandHome(body.value));
          const error = body.value && findToolchainError(expandHome(body.value), getConfigDirectory());
          if (error) return status(400, { error });
          preferences.set("rust.toolchain", path);
          await onToolchain();
          return preferences.get();
        },
        { body: t.Object({ value: t.String() }) },
      )
  );
}

/**
 * Where the server keeps its files. In development, this is in the working directory, apart from those of an installed
 * server. Otherwise, it follows the XDG Base Directory Specification, which says to ignore a relative path.
 */
export function getConfigDirectory() {
  // The build only fills in NODE_ENV where it is written out like this.
  if (process.env.NODE_ENV !== "production") return resolve("data");
  const { XDG_CONFIG_HOME } = process.env;
  const parent =
    XDG_CONFIG_HOME && isAbsolute(XDG_CONFIG_HOME) ? XDG_CONFIG_HOME : join(homedir(), ".config");
  return join(parent, "mp-dev");
}
