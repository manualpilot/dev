import { type ContentChange, type Range, REQUEST_CANCELLED } from "./protocol.ts";
import { readMessages } from "./rpc.ts";

/*
 * A small language server for tests, which a test can have do what goes wrong with real ones. What is in a text tells it
 * that: it marks each "wrong", ends with the first "crash", and never answers a question about one with "slow". Its hovers
 * are the texts that it has, and how many questions were cancelled. With "garbage" as an argument, it talks nonsense.
 */

interface Message {
  id?: number;
  method: string;
  params: {
    id?: number;
    textDocument?: { uri: string; version: number; text?: string };
    contentChanges?: ContentChange[];
  };
}

const texts = new Map<string, string>();
let cancelled = 0;

function send(message: unknown) {
  const content = JSON.stringify({ jsonrpc: "2.0", ...(message as object) });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(content)}\r\n\r\n${content}`);
}

function check(uri: string, version: number, text: string) {
  texts.set(uri, text);
  if (text.includes("crash")) {
    console.error("It broke");
    process.exit(1);
  }
  const diagnostics = text.split("\n").flatMap((content, line) =>
    [...content.matchAll(/wrong/g)].map(({ index }) => {
      const range: Range = { start: { line, character: index }, end: { line, character: index + 5 } };
      return { range, severity: 1, message: "This is wrong" };
    }),
  );
  send({ method: "textDocument/publishDiagnostics", params: { uri, version, diagnostics } });
}

if (process.argv.includes("garbage")) {
  process.stdout.write("x".repeat(10_000));
  await Bun.sleep(60_000);
}
// It has a group of its own, as those that Cargo gets.
if (process.argv.includes("child")) {
  const child = Bun.spawn(["setsid", "--fork", "sh", "-c", "exec sleep 61.5"], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  await child.exited;
}
for await (const content of readMessages(Bun.stdin.stream())) {
  const { id, method, params }: Message = JSON.parse(content);
  const { uri = "", version = 0, text = "" } = params?.textDocument ?? {};
  switch (method) {
    case "initialize":
      send({ id, result: { capabilities: { textDocumentSync: 1, hoverProvider: true } } });
      break;
    case "textDocument/didOpen":
      check(uri, version, text);
      break;
    case "textDocument/didChange":
      check(uri, version, params.contentChanges?.at(-1)?.text ?? "");
      break;
    case "textDocument/didClose":
      texts.delete(uri);
      break;
    case "textDocument/hover":
      if (!texts.get(uri)?.includes("slow"))
        send({ id, result: { contents: `${[...texts.values()].join("|")} ${cancelled}` } });
      break;
    case "$/cancelRequest":
      cancelled++;
      send({ id: params.id, error: { code: REQUEST_CANCELLED, message: "cancelled" } });
      break;
    case "shutdown":
      send({ id, result: null });
      break;
    case "exit":
      process.exit(0);
  }
}
