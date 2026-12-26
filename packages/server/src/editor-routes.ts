import editorCore from "modern-monaco/editor-core" with { type: "file" };
import editorWorker from "modern-monaco/editor-worker" with { type: "file" };
import editorWorkerMain from "modern-monaco/editor-worker-main" with { type: "file" };
import onigWasm from "modern-monaco/onig.wasm" with { type: "file" };
import { collectGrammars, readGrammarsVersion } from "./editor-files.ts" with { type: "macro" };

/** What modern-monaco loads while it runs. The names are those that its files know each other by. */
const FILES = {
  "editor-core.mjs": editorCore,
  "editor-worker.mjs": editorWorker,
  "editor-worker-main.mjs": editorWorkerMain,
  "onig.wasm": onigWasm,
};
const GRAMMARS = collectGrammars();
const GRAMMARS_VERSION = readGrammarsVersion();

/**
 * The files of the editor in the web app, by their paths. It would get them from a CDN otherwise. That is also where
 * the paths of the grammars come from.
 */
export const EDITOR_ROUTES: Record<string, Response> = {};
for (const [name, path] of Object.entries(FILES)) {
  const file = Bun.file(path);
  // Not the file itself, as Bun only tells browsers whether it has changed for what is in memory.
  EDITOR_ROUTES[`/modern-monaco/${name}`] = toResponse(await file.bytes(), file.type);
}
for (const [name, grammar] of Object.entries(GRAMMARS)) {
  EDITOR_ROUTES[`/tm-grammars@${GRAMMARS_VERSION}/grammars/${name}`] = toResponse(
    grammar,
    "application/json",
  );
}

/** Browsers keep it, but ask each time whether there is another one, which there can be after an update. */
function toResponse(body: Uint8Array<ArrayBuffer> | string, type: string) {
  return new Response(body, { headers: { "Content-Type": type, "Cache-Control": "no-cache" } });
}
