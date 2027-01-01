import type { Service } from "../run.ts";

/** In bytes. An answer with more than this is not one that anything here could use. */
const MAX_MESSAGE_SIZE = 64 * 1024 * 1024;
/** In bytes. A header only has the length. */
const MAX_HEADER_SIZE = 4096;

const HEADER_END = "\r\n\r\n";
const METHOD_NOT_FOUND = -32601;

/** What a server answers when it cannot do something. */
export class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

interface Message {
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

interface Handlers {
  /** Answers what the server asks. Returns undefined if it does not know the method. */
  onRequest: (method: string, params: unknown) => unknown;
  onNotification: (method: string, params: unknown) => void;
  /** Called when the other side breaks the rules, which ends the conversation. */
  onBroken: (error: Error) => void;
}

interface Waiting {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

/** Talks JSON-RPC with a service over its input and output, as the Language Server Protocol does. */
export function openRpc({ stdin, stdout }: Pick<Service, "stdin" | "stdout">, handlers: Handlers) {
  const waiting = new Map<number, Waiting>();
  let count = 0;
  let isClosed = false;

  const send = (message: Message) => {
    if (isClosed) return;
    const content = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
    try {
      stdin.write(`Content-Length: ${content.length}${HEADER_END}`);
      stdin.write(content);
      // It can have ended already. Whoever waits for an answer hears of that.
      Promise.resolve(stdin.flush()).catch(() => {});
    } catch {}
  };
  const close = () => {
    isClosed = true;
    for (const { reject } of waiting.values()) reject(new Error("The language server has stopped"));
    waiting.clear();
  };

  const answer = async (id: number | string, method: string, params: unknown) => {
    try {
      const result = await handlers.onRequest(method, params);
      if (result !== undefined) return send({ id, result });
      send({ id, error: { code: METHOD_NOT_FOUND, message: `There is no ${method}` } });
    } catch (error) {
      send({ id, error: { code: -32603, message: String(error) } });
    }
  };
  const receive = ({ id, method, params, result, error }: Message) => {
    if (method !== undefined) {
      if (id === undefined || id === null) handlers.onNotification(method, params);
      else void answer(id, method, params);
      return;
    }
    const request = waiting.get(Number(id));
    if (!request) return;
    waiting.delete(Number(id));
    if (error) request.reject(new RpcError(error.code, String(error.message)));
    else request.resolve(result ?? null);
  };
  const read = async () => {
    for await (const content of readMessages(stdout)) {
      if (isClosed) return;
      receive(JSON.parse(content));
    }
  };
  read().then(close, (error) => {
    if (isClosed) return;
    close();
    handlers.onBroken(error);
  });

  return {
    notify: (method: string, params: unknown) => send({ method, params }),
    /** Throws an RpcError if the server does not answer with a result. Tells it when the signal says to stop. */
    request: async <Result>(method: string, params: unknown, signal?: AbortSignal): Promise<Result> => {
      signal?.throwIfAborted();
      if (isClosed) throw new Error("The language server has stopped");
      const id = ++count;
      const cancel = () => {
        const request = waiting.get(id);
        if (!request) return;
        waiting.delete(id);
        send({ method: "$/cancelRequest", params: { id } });
        request.reject(signal?.reason);
      };
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        return await new Promise<Result>((resolve, reject) => {
          waiting.set(id, { resolve: resolve as Waiting["resolve"], reject });
          send({ id, method, params });
        });
      } finally {
        signal?.removeEventListener("abort", cancel);
      }
    },
    close,
  };
}

/** Takes what a server prints apart into the JSON of each message. Throws if it is something else. */
export async function* readMessages(stream: ReadableStream<Uint8Array>) {
  let chunks: Buffer[] = [];
  let size = 0;
  /** That of the content, once its header is there. */
  let length: number | undefined;
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
    size += chunk.length;
    // A long message comes in many chunks, which are only put together once it is complete.
    while (size > 0 && (length === undefined || size >= length)) {
      const all = chunks.length === 1 && chunks[0] ? chunks[0] : Buffer.concat(chunks);
      let rest = all;
      if (length === undefined) {
        const end = all.indexOf(HEADER_END);
        if (end === -1) {
          if (size > MAX_HEADER_SIZE) throw new Error("This is not a message of a language server");
          chunks = [all];
          break;
        }
        length = Number(/^content-length: *(\d+)/im.exec(all.toString("latin1", 0, end))?.[1]);
        if (!(length <= MAX_MESSAGE_SIZE)) throw new Error(`A message cannot have the length ${length}`);
        rest = all.subarray(end + HEADER_END.length);
      }
      if (rest.length >= length) {
        yield rest.toString("utf8", 0, length);
        rest = rest.subarray(length);
        length = undefined;
      }
      chunks = [rest];
      size = rest.length;
      if (length !== undefined) break;
    }
  }
}
