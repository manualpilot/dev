import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { type Api, createApi } from "./api.ts";
import { openDatabase } from "./database.ts";

let db: Database;
let server: Api;
let workspaces: ReturnType<typeof treaty<Api>>["api"]["workspaces"];

beforeEach(async () => {
  db = openDatabase(":memory:");
  server = createApi(db);
  workspaces = treaty(server).api.workspaces;
  for (const name of ["one", "two"]) await workspaces.post({ name, directory: "/" });
});

/** The window that makes the requests. */
const ME = { query: { window: "me" } };

async function open(name: string) {
  return (await workspaces({ name }).open.post()).data?.sessions.map((session) => session.name);
}

async function names(name: string) {
  return (await workspaces({ name }).sessions.get()).data?.map((session) => session.name);
}

async function add(name: string) {
  const { data } = await workspaces({ name }).sessions.post();
  if (!data) throw new Error("the session was not added");
  return data;
}

test("a workspace gets its first session when it is opened, and no other after that", async () => {
  expect(db.query("SELECT * FROM sessions").all()).toEqual([]);
  expect(await open("one")).toEqual(["1"]);
  expect(await open("one")).toEqual(["1"]);
  await add("one");
  expect(await open("one")).toEqual(["1", "2"]);
  expect(await open("two")).toEqual(["1"]);
});

test("sessions are numbered in each workspace on its own", async () => {
  for (const name of ["1", "2", "3"]) expect((await add("one")).name).toBe(name);
  expect((await add("two")).name).toBe("1");
  expect(await names("one")).toEqual(["1", "2", "3"]);
  expect(await names("two")).toEqual(["1"]);
});

test("a session has the largest number plus one, also after others were renamed or are gone", async () => {
  const [first, second, third] = [await add("one"), await add("one"), await add("one")];
  await workspaces({ name: "one" }).sessions({ id: third.id }).patch({ name: "mine" });
  expect((await add("one")).name).toBe("4");
  db.query("DELETE FROM sessions WHERE id IN (?, ?)").run(first.id, second.id);
  expect((await add("one")).name).toBe("5");
  expect(await names("one")).toEqual(["mine", "4", "5"]);
});

test.each(["mine", "7", "2", "Fix the bug / 100% ü 🙂", "a".repeat(500)])(
  "a session can be renamed to %j, and stays in its place",
  async (name) => {
    const { id } = await add("one");
    await add("one");
    const { data } = await workspaces({ name: "one" })
      .sessions({ id })
      .patch({ name: ` ${name} ` });
    expect(data).toEqual({ id, name, connected: 0 });
    expect(await names("one")).toEqual([name, "2"]);
  },
);

test("a closed session is gone, and the others are left", async () => {
  const [, second, third] = [await add("one"), await add("one"), await add("one")];
  await add("two");
  const close = async (workspace: string, id: number) =>
    (await workspaces({ name: workspace }).sessions({ id }).delete(null, ME)).data?.map(
      (session) => session.name,
    );
  expect(await close("one", second.id)).toEqual(["1", "3"]);
  // As when two windows close it.
  expect(await close("one", second.id)).toEqual(["1", "3"]);
  expect(await close("two", third.id)).toEqual(["1"]);
  expect(await names("one")).toEqual(["1", "3"]);
  expect((await add("one")).name).toBe("4");
});

test("closing the last session of a workspace starts a new one", async () => {
  const first = await add("one");
  const { data } = await workspaces({ name: "one" }).sessions({ id: first.id }).delete(null, ME);
  expect(data).toEqual([{ id: first.id + 1, name: "1", connected: 0 }]);
  expect(await names("one")).toEqual(["1"]);
});

test("a session cannot be without a name", async () => {
  const { id } = await add("one");
  for (const name of ["", "  "]) {
    expect((await workspaces({ name: "one" }).sessions({ id }).patch({ name })).status).toBe(400);
  }
  expect(await names("one")).toEqual(["1"]);
});

test("the sessions of a workspace are deleted along with it, and their ids are not used again", async () => {
  await add("two");
  const { id } = await add("one");
  await workspaces({ name: "one" }).delete();
  expect(db.query("SELECT name FROM sessions").values()).toEqual([["1"]]);
  await workspaces.post({ name: "one", directory: "/" });
  expect((await add("one")).id).toBeGreaterThan(id);
});

test("a session that does not exist, or is in another workspace, is not found", async () => {
  const { id } = await add("one");
  const nope = workspaces({ name: "nope" }).sessions;
  expect((await nope.get()).status).toBe(404);
  expect((await nope.post()).status).toBe(404);
  expect((await nope({ id }).patch({ name: "a" })).status).toBe(404);
  expect((await nope({ id }).delete(null, ME)).status).toBe(404);
  expect((await workspaces({ name: "two" }).sessions({ id }).patch({ name: "a" })).status).toBe(404);
  expect(
    (
      await workspaces({ name: "one" })
        .sessions({ id: id + 1 })
        .patch({ name: "a" })
    ).status,
  ).toBe(404);
  expect(await names("one")).toEqual(["1"]);
});

describe("while windows are open", () => {
  let providers: HocuspocusProvider[];
  let id: number;

  beforeEach(async () => {
    server.listen(0);
    providers = [];
    id = (await add("one")).id;
  });

  afterEach(async () => {
    for (const provider of providers) provider.destroy();
    await server.stop(true);
  });

  async function until(check: () => boolean | Promise<boolean>) {
    const end = Date.now() + 3000;
    while (!(await check())) {
      if (Date.now() > end) throw new Error("it did not happen in time");
      await Bun.sleep(5);
    }
  }

  /** Opens a document as a window with this name would, and returns the messages that it gets. */
  async function connect(window: string, name = `session-${id}`) {
    const url = `ws://localhost:${server.server?.port}/api/documents?window=${window}`;
    const messages: string[] = [];
    const onStateless = ({ payload }: { payload: string }) => messages.push(payload);
    const provider = new HocuspocusProvider({ url, name, onStateless });
    providers.push(provider);
    await until(() => provider.isSynced);
    return { provider, messages };
  }

  const session = () => workspaces({ name: "one" }).sessions({ id });
  const counts = async () =>
    (await workspaces({ name: "one" }).sessions.get()).data?.map(({ connected }) => connected);

  test("the list has how many have each session open, each window only once", async () => {
    await add("one");
    expect(await counts()).toEqual([0, 0]);
    const { provider } = await connect("a");
    await connect("b");
    await connect("b");
    await connect("b", `session-${id + 1}`);
    await connect("c", "layout");
    expect(await counts()).toEqual([2, 1]);
    provider.destroy();
    await until(async () => (await counts())?.[0] === 1);
  });

  test("all of them hear of every change to the sessions, and to who has them open", async () => {
    const { messages } = await connect("a", "layout");
    /** Expects a message because of something, and no more than that. */
    const expectMessage = async (cause: () => Promise<unknown>) => {
      // The ones from before can still be on their way.
      await Bun.sleep(50);
      messages.length = 0;
      await cause();
      await until(() => messages.length > 0);
      await Bun.sleep(50);
      expect(messages).toEqual(["changed"]);
    };
    const { provider } = await connect("b");
    await expectMessage(async () => provider.destroy());
    await expectMessage(() => connect("b"));
    await expectMessage(() => add("two"));
    await expectMessage(() => session().patch({ name: "mine" }));
    await expectMessage(() => session().delete(null, { query: { ...ME.query, force: true } }));
  });

  test("a session closes when only the one that closes it has it open", async () => {
    await connect("me");
    expect((await session().delete(null, ME)).status).toBe(200);
  });

  test("a session that others have open only closes with force", async () => {
    for (const window of ["me", "a", "b"]) await connect(window);
    for (const force of [undefined, false]) {
      const { error } = await session().delete(null, { query: { ...ME.query, force } });
      expect(error?.status).toBe(409);
      expect(error?.value).toEqual({ others: 2 });
    }
    expect(await names("one")).toEqual(["1"]);

    const { data } = await session().delete(null, { query: { ...ME.query, force: true } });
    expect(data).toEqual([{ id: id + 1, name: "1", connected: 0 }]);
  });
});
