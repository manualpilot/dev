import { afterEach, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { spawnService } from "../run.ts";
import { SandboxError } from "../sandbox/bubblewrap.ts";
import { LanguageServer } from "./server.ts";
import { until } from "./test-window.ts";
import type { LanguageServerStatus } from "./types.ts";

const SCRIPT = join(import.meta.dir, "test-server.ts");
const FILE = "/project/a.txt";

let servers: LanguageServer[] = [];
afterEach(async () => {
  await Promise.all(servers.map((server) => server.stop()));
  servers = [];
});

const startScript = (...args: string[]) =>
  spawnService([process.execPath, SCRIPT, ...args], "/", process.env);

/** Starts a server, and collects what there is to know about it. */
function start(prepare: ConstructorParameters<typeof LanguageServer>[1]["prepare"]) {
  const states: Omit<LanguageServerStatus, "id">[] = [];
  const server: LanguageServer = new LanguageServer("ty", {
    root: "/project",
    prepare,
    onStatus: () => {
      const { id, ...state } = server.status;
      states.push(state);
    },
    onFindings: () => {},
  });
  servers.push(server);
  return {
    server,
    states,
    isReady: () => until(() => server.status.state === "ready"),
    hasFailed: () => until(() => server.status.state === "failed"),
    hover: async (signal = new AbortController().signal) => {
      const params = { textDocument: { uri: `file://${FILE}` }, position: { line: 0, character: 0 } };
      const answer = await server.client?.request<{ contents: string }>("textDocument/hover", params, signal);
      return answer?.contents;
    },
    findings: () =>
      server.client?.getFindings(FILE).flatMap(({ version, items }) => items.map(() => version)) ?? [],
  };
}

const toText = (text: string, version = 1) => ({
  language: "text",
  source: { text, version },
  isChecked: true,
});

test("it has the files from before it was ready, and those after that", async () => {
  const { server, isReady, hover, findings } = start(async () => ({ start: async () => startScript() }));
  const source = { text: "one wrong", version: 1 };
  server.open(FILE, { ...toText(""), source });
  await isReady();
  await until(() => findings().length === 1);
  expect(await hover()).toBe("one wrong 0");
  // This one only takes whole texts.
  Object.assign(source, { text: "wrong wrong", version: 2 });
  server.change(FILE, [
    { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, text: "wrong" },
  ]);
  await until(() => findings().length === 2);
  expect(findings()).toEqual([2, 2]);
  expect(await hover()).toBe("wrong wrong 0");
  server.close(FILE);
  expect(findings()).toEqual([]);
});

test("one that ends by itself starts again with its files, but not forever", async () => {
  const errors = spyOn(console, "error").mockImplementation(() => {});
  let count = 0;
  const { server, states, isReady, hasFailed, hover } = start(async () => {
    count++;
    return { start: async () => startScript() };
  });
  const source = { text: "fine", version: 1 };
  server.open(FILE, { ...toText(""), source });
  await isReady();
  const { client } = server;
  // Only the server knows this one.
  client?.change(FILE, [{ text: "crash" }]);
  Object.assign(source, { text: "crash" });
  client?.change(FILE, [{ text: "crash" }]);
  await hasFailed();
  expect(count).toBe(4);
  expect(server.status.error).toBe("ty keeps stopping");
  expect(errors).toHaveBeenCalledWith("ty keeps stopping: It broke");
  expect(states.filter(({ state }) => state === "ready")).toHaveLength(4);

  source.text = "fine again";
  void server.restart();
  await isReady();
  expect(await hover()).toBe("fine again 0");
  errors.mockRestore();
});

test("a question that nobody waits for anymore ends for the server too", async () => {
  const { server, isReady, hover } = start(async () => ({ start: async () => startScript() }));
  const source = { text: "slow", version: 1 };
  server.open(FILE, { ...toText(""), source });
  await isReady();
  const controller = new AbortController();
  const question = hover(controller.signal);
  await Bun.sleep(20);
  controller.abort(new Error("gone"));
  expect(question).rejects.toThrow("gone");
  await question.catch(() => {});
  source.text = "fast";
  server.change(FILE, []);
  expect(await hover()).toBe("fast 1");
});

test("without what it needs, or without a sandbox, it says so", async () => {
  const missing = start(async () => undefined);
  await missing.hasFailed();
  expect(missing.server.status).toEqual({ id: "ty", state: "failed", missing: "toolchain" });

  const incomplete = start(async () => ({ start: async () => startScript(), missing: "rust-src" }));
  await incomplete.isReady();
  expect(incomplete.server.status).toEqual({ id: "ty", state: "ready", missing: "rust-src" });

  const closed = start(async () => ({
    start: async () => {
      throw new SandboxError("There is none");
    },
  }));
  await closed.hasFailed();
  expect(closed.server.status.error).toBe("There is none");
  expect(closed.server.needsSandbox).toBe(true);
});

test("one that talks nonsense, or ends at once, has failed", async () => {
  const errors = spyOn(console, "error").mockImplementation(() => {});
  const nonsense = start(async () => ({ start: async () => startScript("garbage") }));
  const gone = start(async () => ({
    start: async () => spawnService(["sh", "-c", "echo 'no such thing' >&2; exit 3"], "/", process.env),
  }));
  await Promise.all([nonsense.hasFailed(), gone.hasFailed()]);
  for (const { server } of [nonsense, gone]) expect(server.status.error).toBe("ty could not start");
  expect(String(errors.mock.calls.find(([, error]) => /no such thing/.test(String(error))))).toContain(
    "no such",
  );
  errors.mockRestore();
});

test("one that does not answer yet ends at once when it is stopped", async () => {
  const service = spawnService(["sleep", "60"], "/", process.env);
  const { server } = start(async () => ({ start: async () => service }));
  await Bun.sleep(50);
  await server.stop();
  const isGone = service.exited.then(() => true);
  expect(await Promise.race([isGone, Bun.sleep(1500).then(() => false)])).toBe(true);
  expect(server.status.state).toBe("starting");
});

test("it can stop at any moment, and then does not start anymore", async () => {
  const { server, states } = start(async () => ({ start: async () => startScript() }));
  await server.stop();
  await Bun.sleep(300);
  expect(server.client).toBeUndefined();
  expect(states.some(({ state }) => state === "ready")).toBe(false);
});
