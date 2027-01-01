import { isDeepStrictEqual } from "node:util";
import type { Service } from "../run.ts";
import { SandboxError } from "../sandbox/bubblewrap.ts";
import { type FileChange, LanguageClient, type ServerText } from "./client.ts";
import { SERVER_NAMES } from "./languages.ts";
import type { ContentChange } from "./protocol.ts";
import type { LanguageServerId, LanguageServerStatus } from "./types.ts";

/** What it takes to start a server. */
export interface Launch {
  start: () => Promise<Service>;
  initializationOptions?: unknown;
  settings?: Readonly<Record<string, unknown>>;
  missing?: LanguageServerStatus["missing"];
}

interface ServerOptions {
  /** The directory of the worktree. */
  root: string;
  /** Finds out how to start it. Without an answer, something is missing that the user has to install. */
  prepare: (signal: AbortSignal) => Promise<Launch | undefined>;
  onStatus: () => void;
  /** Called when there is something else wrong with a file than before. */
  onFindings: (file: string) => void;
}

interface OpenText {
  language: string;
  source: ServerText;
  isChecked: boolean;
}

/** How often a server can end by itself in this time, in milliseconds, before it is not started again. */
const MAX_EXITS = 3;
const EXIT_PERIOD = 3 * 60 * 1000;

/**
 * Keeps a language server running for a session, until it is stopped. If it ends by itself, such as with its sandbox,
 * it is started again with all files that it had.
 */
export class LanguageServer {
  readonly id: LanguageServerId;
  readonly #options: ServerOptions;
  readonly #texts = new Map<string, OpenText>();
  #status: LanguageServerStatus;
  #client: LanguageClient | undefined;
  #starting: AbortController | undefined;
  /** When it has ended by itself, in milliseconds since this process started. */
  #exits: number[] = [];
  /** Whether it failed as there was no sandbox, which can be there later. */
  #needsSandbox = false;
  /** Done once it does not start anymore, whether or not that worked. */
  #started = Promise.withResolvers<void>();

  constructor(id: LanguageServerId, options: ServerOptions) {
    this.id = id;
    this.#options = options;
    this.#status = { id, state: "starting" };
    void this.#start();
  }

  get status() {
    return this.#status;
  }

  /** What talks with it, once it is ready. */
  get client() {
    return this.#client;
  }

  /** Waits until it has started, or until that has failed. */
  async waitForStart(signal: AbortSignal) {
    const { promise, resolve } = Promise.withResolvers<void>();
    const giveUp = () => resolve();
    signal.addEventListener("abort", giveUp);
    await Promise.race([this.#started.promise, promise]);
    signal.removeEventListener("abort", giveUp);
  }

  /** Whether another sandbox is a reason to try again. */
  get needsSandbox() {
    return this.#needsSandbox;
  }

  open(file: string, text: OpenText) {
    this.#texts.set(file, text);
    this.#client?.open(file, text.language, text.source, text.isChecked);
  }

  change(file: string, changes: readonly ContentChange[]) {
    this.#client?.change(file, changes);
  }

  save(file: string) {
    this.#client?.save(file);
  }

  close(file: string) {
    this.#texts.delete(file);
    this.#client?.close(file);
  }

  reportChanges(changes: readonly FileChange[]) {
    this.#client?.reportChanges(changes);
  }

  /** Starts it again, also if it has failed. */
  async restart() {
    this.#exits = [];
    await this.stop();
    await this.#start();
  }

  async stop() {
    this.#starting?.abort();
    this.#starting = undefined;
    this.#started.resolve();
    const client = this.#client;
    this.#client = undefined;
    await client?.stop();
  }

  async #start() {
    const starting = new AbortController();
    const { signal } = starting;
    this.#starting?.abort();
    this.#starting = starting;
    this.#needsSandbox = false;
    this.#update({ state: "starting" });
    try {
      const launch = await this.#options.prepare(signal);
      signal.throwIfAborted();
      if (!launch) {
        this.#update({ state: "failed", missing: "toolchain" });
        return;
      }
      const { start, initializationOptions, settings, missing } = launch;
      const service = await start();
      if (signal.aborted) return void (await service.stop());
      const { root, onFindings } = this.#options;
      // It can take long to answer, and there is nothing that it has to clean up yet.
      const giveUp = () => void service.stop();
      signal.addEventListener("abort", giveUp);
      const client = await LanguageClient.start(service, {
        root,
        initializationOptions,
        settings,
        onFindings,
      }).finally(() => signal.removeEventListener("abort", giveUp));
      if (signal.aborted) return void (await client.stop());
      this.#client = client;
      for (const [file, { language, source, isChecked }] of this.#texts)
        client.open(file, language, source, isChecked);
      this.#update({ state: "ready", ...(missing && { missing }) });
      void client.exited.then(() => this.#handleExit(client));
    } catch (error) {
      if (signal.aborted) return;
      this.#needsSandbox = error instanceof SandboxError;
      if (!this.#needsSandbox) console.error(`${SERVER_NAMES[this.id]} did not start:`, error);
      this.#fail(error instanceof SandboxError ? error.message : `${SERVER_NAMES[this.id]} could not start`);
    }
  }

  #handleExit(client: LanguageClient) {
    // It was stopped.
    if (this.#client !== client) return;
    this.#client = undefined;
    const now = performance.now();
    this.#exits = [...this.#exits.filter((time) => time > now - EXIT_PERIOD), now];
    if (this.#exits.length <= MAX_EXITS) return void this.#start();
    console.error(`${SERVER_NAMES[this.id]} keeps stopping: ${client.lastError ?? "It did not say why"}`);
    this.#fail(`${SERVER_NAMES[this.id]} keeps stopping`);
  }

  #fail(error: string) {
    this.#update({ state: "failed", error });
  }

  #update(status: Omit<LanguageServerStatus, "id">) {
    const now = { id: this.id, ...status };
    if (isDeepStrictEqual(now, this.#status)) return;
    this.#status = now;
    if (status.state === "starting") this.#started = Promise.withResolvers<void>();
    else this.#started.resolve();
    this.#options.onStatus();
  }
}
