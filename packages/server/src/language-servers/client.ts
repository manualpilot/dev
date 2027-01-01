import { basename, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type { Service } from "../run.ts";
import {
  CONTENT_MODIFIED,
  type ContentChange,
  type Diagnostic,
  type DocumentDiagnosticReport,
  type FileEvent,
  type FileSystemWatcher,
  REQUEST_CANCELLED,
  type Registration,
  SERVER_CANCELLED,
  type WorkspaceEdit,
} from "./protocol.ts";
import { openRpc, RpcError } from "./rpc.ts";

/** A text that a language server has open. */
export interface ServerText {
  readonly text: string;
  readonly version: number;
}

/** What a server says is wrong with a version of a text. */
export interface Findings {
  version: number;
  items: readonly Diagnostic[];
}

/** Something that happened to a file, by its path. The types are those of a FileEvent. */
export interface FileChange {
  path: string;
  type: FileEvent["type"];
}

interface ClientOptions {
  /** The directory of the worktree. */
  root: string;
  initializationOptions?: unknown;
  /** By the name of the section that the server asks for. */
  settings?: Readonly<Record<string, unknown>>;
  /** Called when there is something else wrong with a text than before, by the path of its file. */
  onFindings: (file: string) => void;
}

interface OpenText {
  uri: string;
  language: string;
  source: ServerText;
  /** Whether the server should look for errors in it. */
  isChecked: boolean;
  /** What the server said by itself, and what it answered, by the name that it has for that. */
  pushed?: Findings;
  pulled: Map<string, Findings & { resultId?: string }>;
}

type ProviderOptions = NonNullable<Registration["registerOptions"]>;

/** The names of what a server can do, in what it says when it starts. */
const CAPABILITIES = {
  "textDocument/hover": "hoverProvider",
  "textDocument/definition": "definitionProvider",
  "textDocument/typeDefinition": "typeDefinitionProvider",
  "textDocument/implementation": "implementationProvider",
  "textDocument/references": "referencesProvider",
  "textDocument/documentSymbol": "documentSymbolProvider",
  "textDocument/completion": "completionProvider",
  "textDocument/signatureHelp": "signatureHelpProvider",
  "textDocument/codeAction": "codeActionProvider",
  "textDocument/formatting": "documentFormattingProvider",
  "textDocument/rangeFormatting": "documentRangeFormattingProvider",
  "textDocument/rename": "renameProvider",
  "textDocument/diagnostic": "diagnosticProvider",
  "workspace/executeCommand": "executeCommandProvider",
} as const;
export type Method = keyof typeof CAPABILITIES;

/** In milliseconds. A large project can take long, but the start itself does not wait for that. */
const START_TIMEOUT = 60_000;
const STOP_TIMEOUT = 1000;
const REQUEST_TIMEOUT = 60_000;
/** In milliseconds. The server is asked for errors once nobody has changed a text for this long. */
const PULL_DELAY = 100;
/** In milliseconds. This is for when the server was not ready to tell. */
const PULL_RETRY_DELAY = 500;
const MAX_PULL_RETRIES = 20;
/** How often a question is asked again that the server did not answer because of a change. */
const MAX_RETRIES = 3;
/** More than any server needs. */
const MAX_REGISTRATIONS = 1000;
const MAX_WATCHES = 1000;
const MAX_PATTERN_LENGTH = 1000;
/** In bytes. Only the end of what a server prints as errors is kept. */
const MAX_ERROR_OUTPUT = 4096;

/** Talks with a language server, for one worktree. */
export class LanguageClient {
  readonly #service: Service;
  readonly #options: ClientOptions;
  readonly #rpc: ReturnType<typeof openRpc>;
  #capabilities: Partial<Record<string, unknown>> = {};
  readonly #registrations = new Map<string, Registration>();
  /** Tell whether the server wants to know of a change. */
  #watches: ((change: FileChange) => boolean)[] = [];
  /** By the path of the file. */
  readonly #texts = new Map<string, OpenText>();
  #errorOutput = "";
  /** What the server wants to change while it runs a command. */
  #requestedEdits: WorkspaceEdit[] | undefined;
  #isStopped = false;

  /** Starts the conversation with a server. Throws if it does not answer, and ends it then. */
  static async start(service: Service, options: ClientOptions) {
    const client = new LanguageClient(service, options);
    try {
      await client.#initialize();
      return client;
    } catch (error) {
      await service.stop();
      const reason = client.lastError;
      throw reason ? new Error(reason, { cause: error }) : error;
    }
  }

  private constructor(service: Service, options: ClientOptions) {
    this.#service = service;
    this.#options = options;
    this.#rpc = openRpc(service, {
      onRequest: (method, params) => this.#answer(method, params),
      onNotification: (method, params) => this.#receive(method, params),
      onBroken: () => void service.stop(),
    });
    void this.#readErrors();
  }

  /** Resolves when the server is gone, whether or not it was stopped. */
  get exited() {
    return this.#service.exited;
  }

  /** The last line that it has printed as an error, if any. */
  get lastError() {
    return this.#errorOutput.trim().split("\n").at(-1)?.trim() || undefined;
  }

  /** What there is to know about how the server does something, or undefined if it cannot do it. */
  find(method: Method, language?: string): ProviderOptions | undefined {
    const capability = this.#capabilities[CAPABILITIES[method]];
    if (capability) return typeof capability === "object" ? capability : {};
    return this.#findRegistrations(method, language)[0];
  }

  open(file: string, language: string, source: ServerText, isChecked: boolean) {
    const uri = pathToFileURL(file).href;
    this.#texts.set(file, { uri, language, source, isChecked, pulled: new Map() });
    const { text, version } = source;
    this.#rpc.notify("textDocument/didOpen", {
      textDocument: { uri, languageId: language, version, text },
    });
    this.#pullSoon();
  }

  change(file: string, contentChanges: readonly ContentChange[]) {
    const open = this.#texts.get(file);
    if (!open) return;
    const { uri, source } = open;
    const sync = this.#capabilities.textDocumentSync as number | { change?: number } | undefined;
    // Some only want the whole text each time.
    const isFull = (typeof sync === "object" ? sync.change : sync) === 1;
    this.#rpc.notify("textDocument/didChange", {
      textDocument: { uri, version: source.version },
      contentChanges: isFull ? [{ text: source.text }] : contentChanges,
    });
    this.#pullSoon();
  }

  save(file: string) {
    const open = this.#texts.get(file);
    if (!open) return;
    this.#rpc.notify("textDocument/didSave", { textDocument: { uri: open.uri }, text: open.source.text });
    this.#pullSoon();
  }

  close(file: string) {
    const open = this.#texts.get(file);
    if (!open) return;
    this.#texts.delete(file);
    this.#rpc.notify("textDocument/didClose", { textDocument: { uri: open.uri } });
  }

  /** The address that the server knows a file by, if that is open. */
  getUri(file: string) {
    return this.#texts.get(file)?.uri;
  }

  getLanguage(file: string) {
    return this.#texts.get(file)?.language;
  }

  /** What is wrong with a text, as far as the server has told. */
  getFindings(file: string): Findings[] {
    const { pushed, pulled } = this.#texts.get(file) ?? {};
    return [...(pushed ? [pushed] : []), ...(pulled?.values() ?? [])];
  }

  /** Tells the server about changes on the disk, if it wants to know of them. */
  reportChanges(changes: readonly FileChange[]) {
    const wanted = changes.filter((change) => this.#watches.some((isWatched) => isWatched(change)));
    if (wanted.length === 0) return;
    this.#rpc.notify("workspace/didChangeWatchedFiles", {
      changes: wanted.map(({ path, type }): FileEvent => ({ uri: pathToFileURL(path).href, type })),
    });
    this.#pullSoon();
  }

  /** Asks the server something. It may have to be asked again when a text changes meanwhile. */
  async request<Result>(method: string, params: unknown, signal: AbortSignal): Promise<Result> {
    const limited = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)]);
    for (let retries = 0; ; retries++) {
      try {
        return await this.#rpc.request<Result>(method, params, limited);
      } catch (error) {
        const canRetry = error instanceof RpcError && error.code === CONTENT_MODIFIED;
        if (!canRetry || retries >= MAX_RETRIES) throw error;
        await Bun.sleep(PULL_DELAY);
      }
    }
  }

  /** Runs a command of the server, and returns what that wants to change. */
  async execute(command: string, args: readonly unknown[] | undefined, signal: AbortSignal) {
    if (!this.find("workspace/executeCommand")?.commands?.includes(command))
      throw new Error(`The language server has no command ${command}`);
    const edits: WorkspaceEdit[] = [];
    this.#requestedEdits = edits;
    try {
      await this.request("workspace/executeCommand", { command, arguments: args }, signal);
    } finally {
      this.#requestedEdits = undefined;
    }
    return edits;
  }

  async stop() {
    if (this.#isStopped) return this.#service.stop();
    this.#isStopped = true;
    clearTimeout(this.#pullTimer);
    // It only cleans up what it has started if it can end by itself.
    await this.#rpc
      .request("shutdown", undefined, AbortSignal.timeout(STOP_TIMEOUT))
      .then(() => this.#rpc.notify("exit", undefined))
      .catch(() => {});
    this.#rpc.close();
    await Promise.race([this.#service.exited, Bun.sleep(STOP_TIMEOUT)]);
    await this.#service.stop();
  }

  async #initialize() {
    const { root, initializationOptions } = this.#options;
    const rootUri = pathToFileURL(root).href;
    const params = {
      // Any other id would be that of something else in a sandbox, and most servers end when there is no such process.
      processId: null,
      clientInfo: { name: "mp-dev" },
      locale: "en",
      rootUri,
      rootPath: root,
      workspaceFolders: [{ uri: rootUri, name: basename(root) }],
      initializationOptions,
      capabilities: CLIENT_CAPABILITIES,
    };
    const result = await this.#rpc.request<{ capabilities?: Record<string, unknown> } | null>(
      "initialize",
      params,
      AbortSignal.timeout(START_TIMEOUT),
    );
    this.#capabilities = result?.capabilities ?? {};
    const { positionEncoding = "utf-16" } = this.#capabilities;
    if (positionEncoding !== "utf-16")
      throw new Error(`It cannot count in UTF-16, but in ${positionEncoding}`);
    this.#rpc.notify("initialized", {});
  }

  #answer(method: string, params: unknown) {
    switch (method) {
      case "client/registerCapability": {
        for (const registration of (params as { registrations: Registration[] }).registrations) {
          if (this.#registrations.size >= MAX_REGISTRATIONS)
            throw new Error("There are too many registrations");
          this.#registrations.set(registration.id, registration);
        }
        this.#updateWatches();
        this.#pullSoon();
        return null;
      }
      case "client/unregisterCapability": {
        // The name in the protocol has this mistake.
        const { unregisterations } = params as { unregisterations: { id: string }[] };
        for (const { id } of unregisterations) this.#registrations.delete(id);
        this.#updateWatches();
        return null;
      }
      case "workspace/configuration": {
        const { items } = params as { items: { section?: string }[] };
        return items.map(({ section = "" }) => this.#options.settings?.[section] ?? null);
      }
      case "workspace/workspaceFolders": {
        const { root } = this.#options;
        return [{ uri: pathToFileURL(root).href, name: basename(root) }];
      }
      case "workspace/applyEdit": {
        const { edit } = params as { edit: WorkspaceEdit };
        this.#requestedEdits?.push(edit);
        return { applied: this.#requestedEdits !== undefined };
      }
      case "workspace/diagnostic/refresh":
        this.#pullSoon();
        return null;
      case "window/showDocument":
        return { success: false };
      case "window/workDoneProgress/create":
      case "window/showMessageRequest":
      case "workspace/semanticTokens/refresh":
      case "workspace/inlayHint/refresh":
      case "workspace/codeLens/refresh":
      case "workspace/foldingRange/refresh":
      case "workspace/inlineValue/refresh":
        return null;
    }
  }

  #receive(method: string, params: unknown) {
    if (method !== "textDocument/publishDiagnostics") return;
    const { uri, version, diagnostics } = params as {
      uri: string;
      version?: number | null;
      diagnostics: Diagnostic[];
    };
    const file = toPath(uri);
    const open = file === undefined ? undefined : this.#texts.get(file);
    if (file === undefined || !open) return;
    open.pushed = { version: version ?? open.source.version, items: diagnostics };
    this.#options.onFindings(file);
  }

  #updateWatches() {
    this.#watches = this.#findRegistrations("workspace/didChangeWatchedFiles")
      .flatMap(({ watchers = [] }) => watchers)
      .slice(0, MAX_WATCHES)
      .map((watcher) => toMatcher(watcher, this.#options.root));
  }

  #findRegistrations(method: string, language?: string) {
    return [...this.#registrations.values()]
      .filter((registration) => registration.method === method)
      .map(({ registerOptions = {} }) => registerOptions)
      .filter(({ documentSelector }) => {
        if (!language || !documentSelector) return true;
        return documentSelector.some((filter) => {
          const wanted = typeof filter === "string" ? filter : filter.language;
          return wanted === undefined || wanted === language;
        });
      });
  }

  #pullTimer: ReturnType<typeof setTimeout> | undefined;
  #isPulling = false;
  #isOutdated = false;
  #pullRetries = 0;

  #pullSoon(delay = PULL_DELAY) {
    clearTimeout(this.#pullTimer);
    if (this.#isStopped) return;
    this.#pullTimer = setTimeout(() => void this.#pullAll(), delay);
  }

  /** Asks for the errors in all texts, as a change in one can matter to the others. */
  async #pullAll() {
    this.#isOutdated = true;
    if (this.#isPulling) return;
    this.#isPulling = true;
    let isComplete = true;
    while (this.#isOutdated && !this.#isStopped) {
      this.#isOutdated = false;
      const done = await Promise.all([...this.#texts].map(([file, open]) => this.#pull(file, open)));
      isComplete = done.every(Boolean);
    }
    this.#isPulling = false;
    if (isComplete) this.#pullRetries = 0;
    else if (++this.#pullRetries <= MAX_PULL_RETRIES) this.#pullSoon(PULL_RETRY_DELAY);
  }

  /** Returns false if it has to be asked again. */
  async #pull(file: string, open: OpenText) {
    if (!open.isChecked) return true;
    const provider = this.#capabilities.diagnosticProvider as ProviderOptions | undefined;
    const registered = this.#findRegistrations("textDocument/diagnostic", open.language);
    const names = new Set(
      [...(provider ? [provider] : []), ...registered].map(({ identifier }) => identifier),
    );
    const answers = await Promise.all(
      [...names].map(async (identifier) => {
        const key = identifier ?? "";
        const { version } = open.source;
        try {
          const report = await this.#rpc.request<DocumentDiagnosticReport | null>(
            "textDocument/diagnostic",
            {
              textDocument: { uri: open.uri },
              ...(identifier !== undefined && { identifier }),
              previousResultId: open.pulled.get(key)?.resultId,
            },
            AbortSignal.timeout(REQUEST_TIMEOUT),
          );
          if (this.#texts.get(file) !== open) return true;
          const before = open.pulled.get(key);
          const now =
            report?.kind === "full"
              ? { version, items: report.items, resultId: report.resultId }
              : { version, items: before?.items ?? [], resultId: report?.resultId };
          open.pulled.set(key, now);
          if (!isDeepStrictEqual(before, now)) this.#options.onFindings(file);
          return true;
        } catch (error) {
          const isLater =
            error instanceof RpcError &&
            [SERVER_CANCELLED, CONTENT_MODIFIED, REQUEST_CANCELLED].includes(error.code);
          return !isLater;
        }
      }),
    );
    return answers.every(Boolean);
  }

  async #readErrors() {
    const decoder = new TextDecoder();
    for await (const chunk of this.#service.stderr) {
      this.#errorOutput = (this.#errorOutput + decoder.decode(chunk, { stream: true })).slice(
        -MAX_ERROR_OUTPUT,
      );
    }
  }
}

/** The path of the file that an address is for, if it is for one. */
export function toPath(uri: string) {
  try {
    return fileURLToPath(uri);
  } catch {}
}

function toMatcher({ globPattern, kind = 7 }: FileSystemWatcher, root: string) {
  const isString = typeof globPattern === "string";
  const base = isString ? undefined : globPattern.baseUri;
  const directory = base === undefined ? root : toPath(typeof base === "string" ? base : base.uri);
  const pattern = isString ? globPattern : globPattern.pattern;
  const glob = new Bun.Glob(pattern);
  return ({ path, type }: FileChange) => {
    if (directory === undefined || pattern.length > MAX_PATTERN_LENGTH || (kind & (1 << (type - 1))) === 0)
      return false;
    if (pattern.startsWith("/")) return glob.match(path);
    const place = relative(directory, path);
    return !place.startsWith("../") && glob.match(place);
  };
}

const DOCUMENTATION_FORMAT = ["markdown", "plaintext"];
/** All kinds of symbols and completions that the protocol has. */
const listKinds = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

/** What a server can expect from here. It should leave out the rest. */
const CLIENT_CAPABILITIES = {
  general: { positionEncodings: ["utf-16"] },
  workspace: {
    applyEdit: true,
    workspaceEdit: { documentChanges: true },
    configuration: true,
    workspaceFolders: true,
    didChangeWatchedFiles: { dynamicRegistration: true, relativePatternSupport: true },
    diagnostics: { refreshSupport: true },
    executeCommand: {},
  },
  window: { workDoneProgress: true },
  textDocument: {
    synchronization: { didSave: true },
    publishDiagnostics: {
      relatedInformation: true,
      tagSupport: { valueSet: [1, 2] },
      versionSupport: true,
      codeDescriptionSupport: true,
      dataSupport: true,
    },
    diagnostic: { dynamicRegistration: true, relatedDocumentSupport: false },
    hover: { contentFormat: DOCUMENTATION_FORMAT },
    definition: { linkSupport: true },
    typeDefinition: { linkSupport: true },
    implementation: { linkSupport: true },
    references: {},
    documentSymbol: {
      hierarchicalDocumentSymbolSupport: true,
      symbolKind: { valueSet: listKinds(26) },
      tagSupport: { valueSet: [1] },
    },
    completion: {
      completionItem: {
        snippetSupport: true,
        documentationFormat: DOCUMENTATION_FORMAT,
        deprecatedSupport: true,
        preselectSupport: true,
        tagSupport: { valueSet: [1] },
        insertReplaceSupport: true,
        labelDetailsSupport: true,
        resolveSupport: { properties: ["documentation", "detail", "additionalTextEdits"] },
      },
      completionItemKind: { valueSet: listKinds(25) },
      completionList: { itemDefaults: ["editRange", "insertTextFormat", "data"] },
      contextSupport: true,
    },
    signatureHelp: {
      signatureInformation: {
        documentationFormat: DOCUMENTATION_FORMAT,
        parameterInformation: { labelOffsetSupport: true },
        activeParameterSupport: true,
      },
      contextSupport: true,
    },
    codeAction: {
      codeActionLiteralSupport: {
        codeActionKind: {
          valueSet: [
            "",
            "quickfix",
            "refactor",
            "refactor.extract",
            "refactor.inline",
            "refactor.rewrite",
            "source",
          ],
        },
      },
      isPreferredSupport: true,
      disabledSupport: true,
      dataSupport: true,
      resolveSupport: { properties: ["edit", "command"] },
    },
    formatting: {},
    rangeFormatting: {},
    rename: { prepareSupport: true },
  },
};
