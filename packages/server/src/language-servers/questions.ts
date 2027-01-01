import { type openDocuments, parseSessionName, toSessionId } from "../documents.ts";
import type { openSandboxes } from "../sandbox/sandboxes.ts";
import { decode, isText, MAX_SIZE } from "../text-format.ts";
import {
  cut,
  findDiagnostics,
  toActionEntry,
  toActions,
  toCompletionItems,
  toCompletions,
  toDocumentation,
  toFileEdits,
  toHover,
  toPlaces,
  toSharedEdits,
  toSignatures,
  toSymbols,
} from "./answers.ts";
import { type LanguageClient, type Method, toPath } from "./client.ts";
import type { openLanguageServers, WatchedFile } from "./language-servers.ts";
import { isRange } from "./positions.ts";
import type {
  CodeAction,
  Command,
  CompletionItem,
  CompletionList,
  DocumentSymbol,
  Hover,
  Location,
  LocationLink,
  Position,
  Range,
  SignatureHelp,
  SymbolInformation,
  TextEdit,
  WorkspaceEdit,
} from "./protocol.ts";
import type { SharedPosition } from "./shared-text.ts";
import type {
  ActionAnswer,
  CompletionAnswer,
  CompletionDetails,
  FilePlace,
  FileReference,
  SharedEdit,
  TextPosition,
  TextRange,
} from "./types.ts";

/**
 * Where a window asks something: in a file that it has open, by the name of its document, or in one outside of the
 * worktree. The text of the first one comes in another way, so the state is that of the document when the window asked, as
 * a Yjs state vector in base64.
 */
export type QuestionPlace =
  | { name: string; state: string; position: SharedPosition }
  | { session: string; external: string; position: TextPosition };

/** The same for the whole file. */
export type QuestionFile = { name: string; state: string } | { session: string; external: string };

export type PlaceKind = "definition" | "typeDefinition" | "implementation" | "references";

/** What the user can be told, in words that are for them. */
export class QuestionError extends Error {}

/** What a question is about, as a language server knows it. */
interface Subject {
  /** The id of the session. */
  id: number;
  client: LanguageClient;
  uri: string;
  language: string | undefined;
  /** Only there for a file that windows have open, with the version that the question is about. */
  open?: { file: WatchedFile; version: number };
}

/** A list that a server has sent. The window only gets a part of each item, and can ask for the rest. */
interface KnownList<Item> extends Subject {
  items: readonly Item[];
}

/** In characters. */
const MAX_DETAIL_LENGTH = 10_000;
/** Of each kind, as a window can ask about a list while there is a new one already. */
const MAX_LISTS = 50;

const METHODS: Record<PlaceKind, Method> = {
  definition: "textDocument/definition",
  typeDefinition: "textDocument/typeDefinition",
  implementation: "textDocument/implementation",
  references: "textDocument/references",
};

/** Prints a file, but not what never ends. Takes the path and the number of bytes. */
const READ_FILE = '[ -f "$1" ] && exec head -c "$2" -- "$1"';

/** In milliseconds. */
const READ_TIMEOUT = 10_000;

const CHANGED = "The text has changed too much, try again";

/**
 * Asks the language servers what the windows want to know. Everything returns null if there is no server that can tell.
 * The edits for the file of a question go to its window, so that the user can undo them there. Those for other files are
 * made here.
 */
export function openQuestions(
  servers: ReturnType<typeof openLanguageServers>,
  files: ReturnType<typeof openDocuments>["files"],
  sandboxes: ReturnType<typeof openSandboxes>,
) {
  const completions = new Lists<CompletionItem>();
  const actions = new Lists<CodeAction>();

  /** Where the file is depends on the sandbox, if the session has one, so this is read in there. */
  const readExternal = async (id: number, path: string) => {
    if (!servers.hasSession(id)) return;
    const child = await sandboxes.getRun(id)(["/bin/sh", "-c", READ_FILE, "sh", path, String(MAX_SIZE + 1)], {
      cwd: "/",
      signal: AbortSignal.timeout(READ_TIMEOUT),
    });
    const bytes = await new Response(child.stdout).bytes();
    const isRead = (await child.exited) === 0 && bytes.length <= MAX_SIZE && isText(bytes);
    return isRead ? decode(bytes).text : undefined;
  };

  /** Finds the server that a question is for. */
  const findSubject = async (
    place: QuestionFile,
    method: Method,
    signal: AbortSignal,
  ): Promise<Subject | undefined> => {
    if ("external" in place) {
      const id = toSessionId(place.session);
      const path = place.external;
      if (id === undefined || !path.startsWith("/")) return;
      const text = await readExternal(id, path);
      const client = text === undefined ? undefined : servers.openExternal(id, path, text);
      const uri = client?.getUri(path);
      if (!client?.find(method) || uri === undefined) return;
      return { id, client, uri, language: undefined };
    }
    const { id, path } = parseSessionName(place.name) ?? {};
    if (id === undefined || path === undefined) return;
    const file = await servers.waitForFile(id, path, signal);
    // Without an answer, the editor has the words in the file, so that does not have to wait for a server.
    if (method !== "textDocument/completion") await file?.server?.waitForStart(signal);
    if (!file || !(await file.text.waitFor(place.state, signal))) return;
    const client = file.server?.client;
    const uri = client?.getUri(file.file);
    if (!client || uri === undefined) return;
    const language = client.getLanguage(file.file);
    if (!client.find(method, language)) return;
    return { id, client, uri, language, open: { file, version: file.text.version } };
  };
  const findPlace = async (place: QuestionPlace, method: Method, signal: AbortSignal) => {
    const subject = await findSubject(place, method, signal);
    if (!subject) return;
    const { open, uri } = subject;
    const position = "external" in place ? place.position : toPosition(open?.file, place.position);
    return position && { ...subject, position, params: { textDocument: { uri }, position } };
  };

  /**
   * Makes the changes that a server wants to other files, and returns those for the file of the question. Throws a
   * QuestionError if that does not work.
   */
  const applyEdits = async ({ id, open }: Subject, all: readonly WorkspaceEdit[]): Promise<SharedEdit[]> => {
    // What the windows have open can change while this waits for the others.
    const versions = new Map(servers.listFiles(id).map((file) => [file.path, file.text.version]));
    const closed = new Map<string, readonly TextEdit[]>();
    const opened: { file: WatchedFile; edits: readonly TextEdit[]; version: number }[] = [];
    let edits: ReturnType<typeof toFileEdits>;
    try {
      edits = toFileEdits(all);
    } catch (error) {
      throw new QuestionError(error instanceof Error ? error.message : String(error));
    }
    for (const [uri, change] of edits) {
      const reference = servers.toReference(id, uri);
      if (!reference || "external" in reference)
        throw new QuestionError(`This would change '${toPath(uri) ?? uri}', which is not in the worktree`);
      const { path } = reference;
      const file = servers.findFile(id, path);
      const name = `session-${id}/${path}`;
      if (!file) closed.set(name, [...(closed.get(name) ?? []), ...change.edits]);
      else {
        const known = file === open?.file ? open.version : versions.get(path);
        opened.push({ file, edits: change.edits, version: change.version ?? known ?? file.text.version });
      }
    }
    const error = closed.size > 0 ? await files.edit(closed) : undefined;
    if (error !== undefined) throw new QuestionError(error);
    const own: SharedEdit[] = [];
    for (const { file, edits, version } of opened) {
      const shared = toSharedEdits(edits, file.text, version);
      if (!shared) throw new QuestionError(CHANGED);
      if (file === open?.file) own.push(...shared);
      else file.text.apply(shared);
    }
    return own;
  };

  return {
    /** Reads a file for a window that only shows it, also one that is not in the worktree. */
    readText: async (session: string, file: FileReference) => {
      const id = toSessionId(session);
      if (id === undefined) return;
      return "path" in file ? files.readText(`session-${id}/${file.path}`) : readExternal(id, file.external);
    },

    hover: async (place: QuestionPlace, signal: AbortSignal) => {
      const found = await findPlace(place, "textDocument/hover", signal);
      if (!found) return null;
      return toHover(await found.client.request<Hover | null>("textDocument/hover", found.params, signal));
    },

    /** Finds where something is defined or used. */
    findPlaces: async (
      place: QuestionPlace,
      kind: PlaceKind,
      signal: AbortSignal,
    ): Promise<FilePlace[] | null> => {
      const method = METHODS[kind];
      const found = await findPlace(place, method, signal);
      if (!found) return null;
      const params = {
        ...found.params,
        ...(kind === "references" && { context: { includeDeclaration: true } }),
      };
      type Answer = Location | (Location | LocationLink)[] | null;
      const answer = await found.client.request<Answer>(method, params, signal);
      return toPlaces(answer, (uri) => servers.toReference(found.id, uri));
    },

    complete: async (
      place: QuestionPlace,
      trigger: string | undefined,
      signal: AbortSignal,
    ): Promise<CompletionAnswer | null> => {
      const method = "textDocument/completion";
      const found = await findPlace(place, method, signal);
      if (!found) return null;
      const { client, language, params, position } = found;
      // Another server of the same language can have asked for it.
      const isKnown =
        trigger !== undefined && client.find(method, language)?.triggerCharacters?.includes(trigger);
      if (trigger !== undefined && !isKnown) return null;
      const context = isKnown ? { triggerKind: 2, triggerCharacter: trigger } : { triggerKind: 1 };
      type Answer = CompletionItem[] | CompletionList | null;
      const answer = toCompletionItems(await client.request<Answer>(method, { ...params, context }, signal));
      const list = completions.add({ ...found, items: answer.items });
      return toCompletions(list, answer, position);
    },

    /** Finds what else there is to an item of a list, by its place in that. */
    describeCompletion: async (
      list: string,
      index: number,
      signal: AbortSignal,
    ): Promise<CompletionDetails | null> => {
      const found = completions.find(list, index);
      if (!found?.open) return null;
      const { client, language, item, open } = found;
      const { text } = open.file;
      const { version } = text;
      const canResolve = client.find("textDocument/completion", language)?.resolveProvider;
      const full = canResolve
        ? await client.request<CompletionItem>("completionItem/resolve", item, signal)
        : item;
      // What was in the list is for the text from then, and what the server adds now is for the one that it has.
      const isNew = item.additionalTextEdits === undefined;
      const edits = toSharedEdits(full.additionalTextEdits ?? [], text, isNew ? version : open.version);
      const documentation = toDocumentation(full.documentation);
      return {
        ...(full.detail && { detail: cut(full.detail, MAX_DETAIL_LENGTH) }),
        ...(documentation && { documentation }),
        edits: edits ?? [],
      };
    },

    findSignatures: async (place: QuestionPlace, signal: AbortSignal) => {
      const method = "textDocument/signatureHelp";
      const found = await findPlace(place, method, signal);
      if (!found) return null;
      return toSignatures(await found.client.request<SignatureHelp | null>(method, found.params, signal));
    },

    listSymbols: async (file: QuestionFile, signal: AbortSignal) => {
      const method = "textDocument/documentSymbol";
      const found = await findSubject(file, method, signal);
      if (!found) return null;
      type Answer = (DocumentSymbol | SymbolInformation)[] | null;
      const params = { textDocument: { uri: found.uri } };
      return toSymbols(await found.client.request<Answer>(method, params, signal));
    },

    /** Finds the name that can change in a place. */
    findName: async (place: QuestionPlace, signal: AbortSignal): Promise<{ range: TextRange | null }> => {
      const found = await findPlace(place, "textDocument/rename", signal);
      const provider = found?.client.find("textDocument/rename", found.language);
      const error = new QuestionError("This cannot be renamed");
      if (!found || !provider) throw error;
      // The editor takes the word there.
      if (!provider.prepareProvider) return { range: null };
      type Answer = Range | { range: Range } | { defaultBehavior: boolean } | null;
      const answer = await found.client
        .request<Answer>("textDocument/prepareRename", found.params, signal)
        .catch(() => null);
      if (!answer) throw error;
      const range = "range" in answer ? answer.range : answer;
      return { range: isRange(range) ? range : null };
    },

    rename: async (place: QuestionPlace, newName: string, signal: AbortSignal) => {
      const method = "textDocument/rename";
      const found = await findPlace(place, method, signal);
      const error = new QuestionError("This cannot be renamed");
      if (!found) throw error;
      const answer = await found.client
        .request<WorkspaceEdit | null>(method, { ...found.params, newName }, signal)
        .catch(() => null);
      if (!answer) throw error;
      return { edits: await applyEdits(found, [answer]) };
    },

    /** Lists what the server can change in a part of a file, such as to fix an error there. */
    listActions: async (
      file: Extract<QuestionFile, { name: string }>,
      range: { start: SharedPosition; end: SharedPosition },
      only: string | undefined,
      signal: AbortSignal,
    ): Promise<ActionAnswer | null> => {
      const method = "textDocument/codeAction";
      const found = await findSubject(file, method, signal);
      if (!found?.open) return null;
      const { client, uri, open } = found;
      const { text, file: path } = open.file;
      const [start, end] = [text.fromShared(range.start), text.fromShared(range.end)];
      if (start === undefined || end === undefined) return null;
      const params = {
        textDocument: { uri },
        range: { start: text.lines.toPosition(start), end: text.lines.toPosition(end) },
        context: {
          diagnostics: findDiagnostics(client.getFindings(path), text, { start, end }),
          ...(only !== undefined && { only: [only] }),
          triggerKind: 1,
        },
      };
      const answer = await client.request<(CodeAction | Command)[] | null>(method, params, signal);
      const items = toActions(answer);
      return { list: actions.add({ ...found, items }), actions: items.map(toActionEntry) };
    },

    /** Runs one of those, by its place in the list. */
    runAction: async (list: string, index: number, signal: AbortSignal) => {
      const found = actions.find(list, index);
      if (!found) throw new QuestionError(CHANGED);
      const { client, language, item } = found;
      const canResolve = client.find("textDocument/codeAction", language)?.resolveProvider;
      const isComplete = !canResolve || item.edit || (item.command && !item.data);
      // What was in the list is for the text from then, and what the server adds now is for the one that it has.
      const subject = isComplete ? found : { ...found, open: toNow(found.open) };
      const action = isComplete ? item : await client.request<CodeAction>("codeAction/resolve", item, signal);
      const edits = await applyEdits(subject, action.edit ? [action.edit] : []);
      const { command } = action;
      if (!command) return { edits };
      const requested = await client.execute(command.command, command.arguments, signal);
      return { edits: [...edits, ...(await applyEdits({ ...found, open: toNow(found.open) }, requested))] };
    },

    /** Formats a file, or a part of it. */
    format: async (
      file: Extract<QuestionFile, { name: string }>,
      range: { start: SharedPosition; end: SharedPosition } | undefined,
      options: { tabSize: number; insertSpaces: boolean },
      signal: AbortSignal,
    ) => {
      const method = range ? "textDocument/rangeFormatting" : "textDocument/formatting";
      const found = await findSubject(file, method, signal);
      if (!found?.open) return null;
      const { client, uri, open } = found;
      const { text } = open.file;
      const start = range && toPosition(open.file, range.start);
      const end = range && toPosition(open.file, range.end);
      if (range && (!start || !end)) return null;
      const params = { textDocument: { uri }, options, ...(range && { range: { start, end } }) };
      const edits = toSharedEdits(
        await client.request<TextEdit[] | null>(method, params, signal),
        text,
        open.version,
      );
      if (!edits) throw new QuestionError(CHANGED);
      return { edits };
    },
  };
}

/** Keeps the last lists that the servers have sent, by ids that nobody can guess. */
class Lists<Item> {
  readonly #lists = new Map<string, KnownList<Item>>();

  add(list: KnownList<Item>) {
    const id = crypto.randomUUID();
    this.#lists.set(id, list);
    const [oldest] = this.#lists.keys();
    if (this.#lists.size > MAX_LISTS && oldest !== undefined) this.#lists.delete(oldest);
    return id;
  }

  find(id: string, index: number) {
    const list = this.#lists.get(id);
    const item = list?.items[index];
    return list && item !== undefined ? { ...list, item } : undefined;
  }
}

function toPosition(file: WatchedFile | undefined, position: SharedPosition): Position | undefined {
  const offset = file?.text.fromShared(position);
  return offset === undefined ? undefined : file?.text.lines.toPosition(offset);
}

/** For a question that is about the text as it is now. */
function toNow(open: Subject["open"]): Subject["open"] {
  return open && { ...open, version: open.file.text.version };
}
