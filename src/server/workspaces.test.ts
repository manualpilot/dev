import { afterAll, beforeEach, expect, setSystemTime, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import { type Api, createApi } from "./api.ts";
import { openDatabase } from "./database.ts";

const DIRECTORY = import.meta.dir;

let server: Api;
let workspaces: ReturnType<typeof treaty<Api>>["api"]["workspaces"];

beforeEach(() => {
  server = createApi(openDatabase(":memory:"));
  workspaces = treaty(server).api.workspaces;
});

// Every request is a second after the one before, so that the order never depends on the speed.
let now = Date.now();
function tick() {
  now += 1000;
  setSystemTime(now);
}
afterAll(() => void setSystemTime());

async function add(name: string, directory = DIRECTORY) {
  tick();
  return workspaces.post({ name, directory });
}

async function names() {
  const { data } = await workspaces.get();
  return data?.map(({ name }) => name);
}

test("an added workspace is in the list", async () => {
  expect((await workspaces.get()).data).toEqual([]);
  expect((await add("one")).data).toEqual({ name: "one", directory: DIRECTORY });
  expect((await workspaces.get()).data).toEqual([{ name: "one", directory: DIRECTORY }]);
});

test("the last opened workspace comes first", async () => {
  for (const name of ["one", "two", "three"]) await add(name);
  expect(await names()).toEqual(["three", "two", "one"]);

  tick();
  const { data } = await workspaces({ name: "one" }).open.post();
  expect(data).toEqual({ name: "one", directory: DIRECTORY, sessions: [{ id: 1, name: "1", connected: 0 }] });
  expect(await names()).toEqual(["one", "three", "two"]);
});

test.each(["a", "7", "My-Project_2", "ifconfig.live", "a~b", "a".repeat(64)])(
  "%s is a valid name, which a URL does not encode",
  async (name) => {
    expect((await add(name)).data?.name).toBe(name);
    expect(new URL(name, "http://localhost").pathname).toBe(`/${name}`);
  },
);

test.each(["", " ", "a b", "a/b", "a%20b", "a?b", "a#b", "é", "a\n", ".", "..", "-a", "api", "a".repeat(65)])(
  "%j is not a valid name",
  async (name) => {
    const { error } = await add(name);
    expect(error?.status).toBe(400);
    expect(error?.value).toMatchObject({ field: "name" });
    expect(await names()).toEqual([]);
  },
);

test("two workspaces cannot have the same name", async () => {
  await add("one");
  const { error } = await add("one", "/");
  expect(error?.status).toBe(409);
  expect(error?.value).toMatchObject({ field: "name" });
  expect((await workspaces.get()).data).toEqual([{ name: "one", directory: DIRECTORY }]);
});

test.each(["", "src", "./src", "~nobody", "~/nope", join(DIRECTORY, "nope"), import.meta.path, "/\0"])(
  "%j is not a valid directory",
  async (directory) => {
    const { error } = await add("one", directory);
    expect(error?.status).toBe(400);
    expect(error?.value).toMatchObject({ field: "directory" });
    expect(await names()).toEqual([]);
  },
);

test("~ is saved as the home directory", async () => {
  expect((await add("one", "~")).data?.directory).toBe(homedir());
  expect((await add("two", "~/")).data?.directory).toBe(homedir());
});

test("the path of a directory is saved in its shortest form", async () => {
  expect((await add("one", `${DIRECTORY}/../server/`)).data?.directory).toBe(DIRECTORY);
});

test("a deleted workspace is gone, and its name can be used again", async () => {
  await add("one");
  await add("two");
  expect((await workspaces({ name: "one" }).delete()).status).toBe(200);
  expect(await names()).toEqual(["two"]);
  expect((await add("one")).status).toBe(200);
});

test("a workspace that does not exist can be neither opened nor deleted", async () => {
  expect((await workspaces({ name: "nope" }).open.post()).status).toBe(404);
  expect((await workspaces({ name: "nope" }).delete()).status).toBe(404);
});
