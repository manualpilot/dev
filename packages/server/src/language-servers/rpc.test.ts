import { expect, test } from "bun:test";
import { openRpc, RpcError, readMessages } from "./rpc.ts";

function toStream(chunks: readonly (string | Uint8Array)[]) {
  return new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const chunk of chunks) controller.enqueue(Buffer.from(chunk as string));
      controller.close();
    },
  });
}

async function readAll(chunks: readonly (string | Uint8Array)[]) {
  return Array.fromAsync(readMessages(toStream(chunks)));
}

function frame(content: string) {
  return `Content-Length: ${Buffer.byteLength(content)}\r\n\r\n${content}`;
}

test("messages are found wherever the chunks end", async () => {
  const messages = ["{}", '{"text":"ä 😀"}', "", '{"last":true}'];
  const bytes = Buffer.from(messages.map(frame).join(""));
  for (const size of [1, 2, 7, 30, bytes.length]) {
    const chunks = Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) =>
      bytes.subarray(index * size, (index + 1) * size),
    );
    expect(await readAll(chunks)).toEqual(messages);
  }
});

test("other headers do not matter", async () => {
  expect(await readAll(["Content-Type: x\r\ncontent-length: 2\r\n\r\n{}"])).toEqual(["{}"]);
});

test.each([
  ["no header", `${"x".repeat(5000)}`],
  ["no length", "Content-Type: x\r\n\r\n{}"],
  ["a length that is too large", "Content-Length: 99999999999\r\n\r\n{}"],
])("something with %s is not a message", async (_, text) => {
  expect(readAll([text])).rejects.toThrow();
});

/** The other side of a conversation, which a test plays itself. */
function start(onRequest: (method: string, params: unknown) => unknown = () => undefined) {
  const output = new TransformStream<Uint8Array, Uint8Array>();
  const writer = output.writable.getWriter();
  const sent: string[] = [];
  let broken: Error | undefined;
  const notified: unknown[] = [];
  const stdin = {
    write: (data: string | Uint8Array) => sent.push(Buffer.from(data as string).toString()),
    flush: () => 0,
  };
  const rpc = openRpc(
    { stdin: stdin as never, stdout: output.readable as never },
    {
      onRequest,
      onNotification: (method, params) => notified.push([method, params]),
      onBroken: (error) => {
        broken = error;
      },
    },
  );
  return {
    rpc,
    notified,
    /** What it got, without the headers. */
    sent: () => sent.filter((_, index) => index % 2 === 1).map((text) => JSON.parse(text)),
    say: (message: unknown) => writer.write(Buffer.from(frame(JSON.stringify(message)))),
    sayRaw: (text: string) => writer.write(Buffer.from(text)),
    end: () => writer.close(),
    broken: () => broken,
  };
}

test("each question gets its own answer, in any order", async () => {
  const { rpc, sent, say } = start();
  const [one, two] = [rpc.request("one", { a: 1 }), rpc.request("two", null)];
  expect(sent()).toEqual([
    { jsonrpc: "2.0", id: 1, method: "one", params: { a: 1 } },
    { jsonrpc: "2.0", id: 2, method: "two", params: null },
  ]);
  await say({ id: 2, result: "second" });
  await say({ id: 1, error: { code: -32801, message: "changed" } });
  expect(await two).toBe("second");
  const error = await one.catch((error) => error);
  expect(error).toBeInstanceOf(RpcError);
  expect(error).toMatchObject({ code: -32801, message: "changed" });
});

test("a question that nobody waits for anymore is cancelled", async () => {
  const { rpc, sent, say } = start();
  const controller = new AbortController();
  const question = rpc.request("slow", {}, controller.signal);
  controller.abort(new Error("gone"));
  expect(question).rejects.toThrow("gone");
  expect(sent().at(-1)).toMatchObject({ method: "$/cancelRequest", params: { id: 1 } });
  // It can come anyway.
  await say({ id: 1, result: "late" });
  expect(rpc.request("other", {}, controller.signal)).rejects.toThrow("gone");
});

test("it answers what the other side asks, also if it does not know that", async () => {
  const { sent, say, notified } = start((method) => {
    if (method === "broken") throw new Error("no");
    return method === "known" ? null : undefined;
  });
  await say({ id: "a", method: "known" });
  await say({ id: "b", method: "unknown" });
  await say({ id: "c", method: "broken" });
  await say({ method: "told", params: [1] });
  await Bun.sleep(10);
  expect(sent()).toEqual([
    { jsonrpc: "2.0", id: "a", result: null },
    { jsonrpc: "2.0", id: "b", error: { code: -32601, message: "There is no unknown" } },
    { jsonrpc: "2.0", id: "c", error: { code: -32603, message: "Error: no" } },
  ]);
  expect(notified).toEqual([["told", [1]]]);
});

test("everyone who waits hears of the end", async () => {
  const { rpc, end, broken } = start();
  const question = rpc.request("one", {});
  await end();
  expect(question).rejects.toThrow("The language server has stopped");
  await question.catch(() => {});
  expect(rpc.request("two", {})).rejects.toThrow("The language server has stopped");
  expect(broken()).toBeUndefined();
});

test("something else than a message ends it", async () => {
  const { rpc, sayRaw, broken } = start();
  const question = rpc.request("one", {});
  await sayRaw("Content-Length: 3\r\n\r\n{x}");
  await question.catch(() => {});
  expect(broken()).toBeInstanceOf(Error);
});
