import type { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDatabase } from "../database.ts";
import { createTemporaryDirectory } from "../test-repository.ts";
import { startLanguageServers, until } from "./test-window.ts";

// These are the real servers, and some read a whole project first.
setDefaultTimeout(40_000);
process.env.SAVE_DELAY = "200";

/** Where the servers are unpacked, which all tests share. */
let shared: string;
let root: string;
let db: Database;
let app: ReturnType<typeof startLanguageServers>;

beforeAll(() => {
  shared = createTemporaryDirectory();
});
afterAll(() => rmSync(shared, { recursive: true }));

beforeEach(() => {
  root = createTemporaryDirectory();
  db = openDatabase(":memory:");
  db.run(
    "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (1, 'one', '/', 0, 0)",
  );
  db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'main', $root)").run({ root });
  app = startLanguageServers(db, shared);
});
afterEach(async () => {
  await app.stop();
  rmSync(root, { recursive: true });
});

function write(path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}
const read = (path: string) => readFileSync(join(root, path), "utf8");

function writeTypeScript(version?: string) {
  const compilerOptions = { strict: true, module: "esnext", moduleResolution: "bundler", types: [] };
  write("tsconfig.json", JSON.stringify({ compilerOptions }));
  if (version) write("package.json", JSON.stringify({ devDependencies: { typescript: version } }));
  write(
    "src/math.ts",
    "/** Adds two numbers. */\nexport function add(a: number, b: number) {\n  return a + b;\n}\n",
  );
  write("src/main.ts", 'import { add } from "./math";\n\nexport const sum: string = add(1, 2);\n');
}

/** What the API answers, which must not be an error. */
async function ask<T>(response: Promise<{ data: { answer: T } | null; error: unknown }>) {
  const { data, error } = await response;
  if (!data) throw new Error(JSON.stringify(error));
  return data.answer;
}

/** The same for what a server has to know. */
async function get<T>(response: Parameters<typeof ask<T>>[0]) {
  const answer = await ask(response);
  if (answer === null) throw new Error("There is no answer");
  return answer as NonNullable<T>;
}

for (const [version, server] of [
  ["^7.0.0", "typescript-7"],
  ["^6.0.0", "typescript-6"],
  ["~5.4", "typescript-5"],
] as const) {
  test(`${server} finds errors, and knows what is in other files`, async () => {
    writeTypeScript(version);
    write("src/other.ts", 'import { add } from "./math";\nadd(3, 4);\n');
    const { api } = app;
    const main = await app.openFile("src/main.ts");
    await until(() => main.problems().length > 0);
    expect(main.languageServer()).toBe(server);
    expect(main.problems()).toEqual([
      { part: "sum", message: "Type 'number' is not assignable to type 'string'.", severity: 1 },
    ]);

    // The text of the window goes another way than its question, which must not overtake it.
    main.replace("string = add(1, 2);", "number = add(1, 2);\nsum.toF");
    const list = await get(api.language.completions.post({ place: main.place("sum.toF|") }));
    const index = list.items.findIndex(({ label }) => label === "toFixed");
    expect(list.items[index]).toMatchObject({ kind: 2, before: 3, after: 0 });
    const details = await get(api.language.completion.post({ list: list.list, index }));
    expect(details.documentation).toContain("fixed-point notation");
    main.replace("sum.toF", "sum.toFixed();");
    await until(() => main.problems().length === 0);

    expect((await get(api.language.hover.post(main.place("ad|d(1")))).text).toContain("Adds two numbers.");
    const places = (mark: string, kind: "definition" | "references") =>
      get(api.language.places.post({ place: main.place(mark), kind }));
    const range = { start: { line: 1, character: 16 }, end: { line: 1, character: 19 } };
    expect(await places("ad|d(1", "definition")).toEqual([{ file: { path: "src/math.ts" }, range }]);
    const references = (await places("ad|d(1", "references")).map(({ file }) => file);
    expect(references).toContainEqual({ path: "src/other.ts" });
    const signatures = await get(api.language.signatures.post(main.place("add(1, |")));
    // Some say it for each signature.
    expect(signatures.signatures[0]?.activeParameter ?? signatures.activeParameter).toBe(1);
    const symbols = await get(api.language.symbols.post(main.file()));
    expect(symbols.map(({ name }) => name)).toEqual(["sum"]);

    // It comes with libraries of its own.
    const [library] = await places("toF|ixed", "definition");
    if (!library || !("external" in library.file)) throw new Error("it is not in a library");
    expect(library.file.external).toMatch(/language-servers\/typescript-\d\.\d\.\d\/lib\/lib\.es5\.d\.ts$/);
    const { data } = await api.language.text.post({ session: "session-1", file: library.file });
    expect(data?.text.split("\n")[library.range.start.line]).toContain("toFixed(");
    const question = { session: "session-1", external: library.file.external, position: library.range.start };
    expect((await get(api.language.hover.post(question))).text).toContain("toFixed");
  });

  test(`${server} changes other files for a new name`, async () => {
    writeTypeScript(version);
    write("src/closed.ts", '\uFEFFimport { add } from "./math";\r\nadd(3, 4);\r\n');
    const { api } = app;
    const math = await app.openFile("src/math.ts");
    const main = await app.openFile("src/main.ts");
    await until(() => main.problems().length > 0);
    const name = await get(api.language.name.post(math.place("function ad|d")));
    expect(name.range).toEqual({ start: { line: 1, character: 16 }, end: { line: 1, character: 19 } });
    expect((await api.language.name.post(math.place("ret|urn"))).error?.status).toBe(409);

    const place = math.place("function ad|d");
    // Someone else types above it at the same time.
    main.text.insert(0, "// First\n");
    const { edits } = await get(api.language.rename.post({ place, newName: "plus" }));
    // The window makes its own changes, so that it can undo them.
    expect(math.text.toString()).toContain("function add(");
    math.apply(edits);
    expect(math.text.toString()).toContain("function plus(");
    await until(() => main.text.toString().includes("plus(1, 2)"));
    expect(main.text.toString()).toStartWith('// First\nimport { plus } from "./math";');
    expect(read("src/closed.ts")).toBe('\uFEFFimport { plus } from "./math";\r\nplus(3, 4);\r\n');
  });
}

test("a new name is given nowhere if one of the files cannot change", async () => {
  writeTypeScript();
  write("src/other.ts", 'import { add } from "./math";\nadd(3, 4);\n');
  const before = read("src/main.ts");
  chmodSync(join(root, "src/other.ts"), 0o444);
  const math = await app.openFile("src/math.ts");
  const { error } = await app.api.language.rename.post({
    place: math.place("function ad|d"),
    newName: "plus",
  });
  expect(error?.status).toBe(409);
  expect(error?.value).toMatchObject({ error: "The server could not change 'src/other.ts'" });
  expect(read("src/main.ts")).toBe(before);
  expect(math.text.toString()).toContain("function add(");
});

test("TypeScript 5 can fix an import, and formats", async () => {
  writeTypeScript("^5.0.0");
  write("src/main.ts", "export   const sum = add(1, 2);\n");
  const { api } = app;
  const main = await app.openFile("src/main.ts");
  await until(() => main.problems().length > 0);
  const found = await get(api.language.actions.post({ file: main.file(), range: main.range("add") }));
  const index = found.actions.findIndex(({ title }) => title.includes("import"));
  expect(found.actions[index]).toMatchObject({ kind: "quickfix", isPreferred: true });
  const fixed = await get(api.language.action.post({ list: found.list, index }));
  main.apply(fixed.edits);
  expect(main.text.toString()).toBe('import { add } from "./math";\n\nexport   const sum = add(1, 2);\n');
  await until(() => main.problems().length === 0);
  const formatted = await get(
    api.language.format.post({ file: main.file(), tabSize: 2, insertSpaces: true }),
  );
  main.apply(formatted.edits);
  expect(main.text.toString()).toBe('import { add } from "./math";\n\nexport const sum = add(1, 2);\n');
  expect((await api.language.action.post({ list: "none", index: 0 })).error?.status).toBe(409);
});

test("an import comes with a completion", async () => {
  writeTypeScript();
  write("src/main.ts", "export const sum = ad\n");
  const { api } = app;
  const main = await app.openFile("src/main.ts");
  await until(() => main.problems().length > 0);
  const find = async () => {
    const list = await get(api.language.completions.post({ place: main.place("sum = ad|") }));
    return { list: list.list, index: list.items.findIndex(({ label }) => label === "add") };
  };
  let found = await find();
  // It looks for what other files export on the side.
  for (let tries = 0; found.index === -1 && tries < 50; tries++) {
    await Bun.sleep(100);
    found = await find();
  }
  const details = await get(api.language.completion.post(found));
  main.apply(details.edits);
  expect(main.text.toString()).toStartWith('import { add } from "./math";\n');
});

test("ty checks Python", async () => {
  write("main.py", 'def double(x: int) -> int:\n    return x * 2\n\n\ndouble("a")\n');
  const { api } = app;
  const session = app.openSession();
  const main = await app.openFile("main.py");
  await until(() => main.problems().length > 0);
  expect(main.problems()).toMatchObject([{ part: '"a"', severity: 1 }]);
  expect(main.rawProblems()[0]).toMatchObject({ source: "ty", code: "invalid-argument-type" });
  expect(session.status().languageServers).toEqual([{ id: "ty", state: "ready" }]);
  const [builtin] = await get(api.language.places.post({ place: main.place("x: in|t"), kind: "definition" }));
  if (!builtin || !("external" in builtin.file)) throw new Error("it is not in a library");
  expect(builtin.file.external).toEndWith("/stdlib/builtins.pyi");
  const { edits } = await get(
    api.language.rename.post({ place: main.place("def dou|ble"), newName: "twice" }),
  );
  main.apply(edits);
  expect(main.text.toString()).toContain('twice("a")');
  main.replace('"a"', "1");
  await until(() => main.problems().length === 0);
});

test("rust-analyzer checks Rust, and Cargo after a save", async () => {
  write("Cargo.toml", '[package]\nname = "x"\nversion = "0.1.0"\nedition = "2021"\n');
  write("src/main.rs", 'mod other;\n\nfn main() {\n    println!("{}", other::name().len());\n}\n');
  write("src/other.rs", 'pub fn name() -> String {\n    String::from("a")\n}\n');
  const { api } = app;
  const session = app.openSession();
  const main = await app.openFile("src/main.rs");
  await until(() => session.status().languageServers?.[0]?.state === "ready");
  expect(session.status().languageServers).toEqual([{ id: "rust-analyzer", state: "ready" }]);
  let found: Awaited<ReturnType<typeof find>>;
  const find = (mark: string) =>
    ask(api.language.places.post({ place: main.place(mark), kind: "definition" }));
  do {
    found = await find("other::na|me");
    await Bun.sleep(50);
  } while (!found?.length);
  expect(found[0]?.file).toEqual({ path: "src/other.rs" });
  // That is only known with the sources of the library.
  expect((await get(api.language.hover.post(main.place("le|n()")))).text).toContain("Returns the length");

  // Only the compiler finds this.
  main.replace("    println!", "    let a = String::new();\n    drop(a);\n    drop(a);\n    println!");
  await until(() => main.problems().some(({ message }) => message.includes("use of moved value")));
});

test("what an agent changes on the disk counts right away", async () => {
  writeTypeScript();
  const main = await app.openFile("src/main.ts");
  await until(() => main.problems().length === 1);
  // Not the file that is open.
  write("src/math.ts", 'export function add(a: number, b: number) {\n  return "";\n}\n');
  await until(() => main.problems().length === 0);
  rmSync(join(root, "src/math.ts"));
  await until(() => main.problems().some(({ message }) => message.includes("Cannot find module")));
  write("new/math.ts", "export const add = (a: number, b: number) => String(a + b);\n");
  renameSync(join(root, "new/math.ts"), join(root, "src/math.ts"));
  await until(() => main.problems().length === 0);
  // The open one.
  write("src/main.ts", "export const sum: string = 1;\n");
  await until(() => main.problems().length === 1);
});

test("another version of TypeScript takes over once it is installed", async () => {
  writeTypeScript();
  const session = app.openSession();
  const main = await app.openFile("src/main.ts");
  await until(() => main.languageServer() === "typescript-7" && main.problems().length === 1);
  write("node_modules/typescript/package.json", JSON.stringify({ version: "5.8.0" }));
  await until(() => main.languageServer() === "typescript-5" && main.problems().length === 1);
  expect(session.status().languageServers?.map(({ id }) => id)).toEqual(["typescript-7", "typescript-5"]);
});

test("the language that was picked decides which server a file has", async () => {
  write("script", "x: int = 'a'\n");
  const script = await app.openFile("script");
  await until(() => script.languageServer() === null);
  await app.api["file-languages"].put({ name: "session-1/script", language: "python" });
  await until(() => script.problems().length === 1);
  await app.api["file-languages"].put({ name: "session-1/script", language: "markdown" });
  await until(() => script.languageServer() === null);
  expect(script.problems()).toEqual([]);
});

test("two windows know the same about a file, also one that comes later", async () => {
  write("main.py", "x: int = 'a'\n");
  const one = await app.openFile("main.py");
  await until(() => one.problems().length === 1);
  one.text.insert(0, "\n");
  const two = await app.openFile("main.py");
  await until(() => two.problems().length === 1);
  expect(two.problems()).toEqual(one.problems());
  expect(app.api).toBeDefined();
  two.replace("'a'", "1");
  await until(() => one.problems().length === 0);
});

test("a server stops some time after its last file has closed", async () => {
  await app.stop();
  app = startLanguageServers(db, shared, { idleDelay: 300 });
  write("main.py", "x: int = 'a'\n");
  const session = app.openSession();
  const first = await app.openFile("main.py");
  await until(() => first.problems().length === 1);
  first.provider.destroy();
  await Bun.sleep(100);
  // Such as when a tab shows something else for a moment.
  const second = await app.openFile("main.py");
  await until(() => second.problems().length === 1);
  await Bun.sleep(400);
  expect(session.status().languageServers).toEqual([{ id: "ty", state: "ready" }]);
  second.provider.destroy();
  await until(() => session.status().languageServers?.length === 0);
  const third = await app.openFile("main.py");
  await until(() => third.problems().length === 1);
});

test("a server can start again when the user wants that", async () => {
  write("main.py", "x: int = 'a'\n");
  const session = app.openSession();
  const main = await app.openFile("main.py");
  await until(() => main.problems().length === 1);
  const restart = (server: "ty" | "rust-analyzer") =>
    app.api.language.restart.post({ session: "session-1", server });
  expect((await restart("rust-analyzer")).status).toBe(404);
  expect((await restart("ty")).status).toBe(200);
  await until(() => session.status().languageServers?.[0]?.state === "ready" && main.problems().length === 1);
});

test("there is no answer without a server, and no text of what is not there", async () => {
  write("notes.txt", "word\n");
  const { api } = app;
  const notes = await app.openFile("notes.txt");
  expect(await ask(api.language.hover.post(notes.place("wo|rd")))).toBeNull();
  expect(await ask(api.language.symbols.post(notes.file()))).toBeNull();
  const readText = (session: string, file: { path: string } | { external: string }) =>
    api.language.text.post({ session, file });
  notes.text.insert(0, "new ");
  await until(() => !notes.provider.hasUnsyncedChanges);
  expect((await readText("session-1", { path: "notes.txt" })).data?.text).toBe("new word\n");
  write("closed.txt", "a\r\nb");
  expect((await readText("session-1", { path: "closed.txt" })).data?.text).toBe("a\nb");
  expect((await readText("session-1", { external: join(root, "closed.txt") })).data?.text).toBe("a\nb");
  for (const file of [{ path: "none" }, { path: "../x" }, { external: "/none" }, { external: "/dev/zero" }])
    expect((await readText("session-1", file)).status).toBe(404);
  expect((await readText("session-2", { path: "notes.txt" })).status).toBe(404);
  expect((await readText("session-1/notes.txt", { path: "notes.txt" })).status).toBe(404);
});

test("the path of a toolchain has to lead to one", async () => {
  const set = (value: string) => app.api.preferences["rust.toolchain"].put({ value });
  expect((await app.api.preferences.get()).data?.["rust.toolchain"]).toBe("");
  for (const path of ["rust", join(root, "none"), root, "/"]) expect((await set(path)).status).toBe(400);
  // The programs of rustup look like those of a toolchain.
  write("cargo/bin/cargo", "");
  expect((await set(join(root, "cargo"))).error?.value).toMatchObject({
    error: "This is not the directory of rustup or of a toolchain",
  });
  mkdirSync(join(root, "rustup/toolchains"), { recursive: true });
  const { data } = await set(`${join(root, "rustup")}/`);
  expect(data?.["rust.toolchain"]).toBe(join(root, "rustup"));
  expect((await set("")).data?.["rust.toolchain"]).toBe("");
  expect(existsSync(join(root, "rustup"))).toBe(true);
});
