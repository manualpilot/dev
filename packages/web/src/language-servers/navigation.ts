import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import type { FileReference } from "@manualpilot/mp-dev-server/language-servers";
import type { editor, IRange } from "modern-monaco/editor-core";
import type { Monaco } from "../files/monaco.ts";
import { parseUri } from "./places.ts";

/** A place that the user was at, or goes to. */
interface Place {
  session: SessionDocumentName;
  file: FileReference;
  range: IRange;
}

/** Shows a part of a file in the main section. */
type Show = (file: FileReference, range: IRange) => void;

/** The session that the page shows, and how to show a file there. */
let current: { session: SessionDocumentName; show: Show } | undefined;

/** More than this is further back than anyone would go. */
const MAX_PLACES = 100;

/** Where the user came from in each session, and where they came back from. The last one is the nearest. */
const history = new Map<SessionDocumentName, { back: Place[]; forward: Place[] }>();

function getHistory(session: SessionDocumentName) {
  const places = history.get(session) ?? { back: [], forward: [] };
  history.set(session, places);
  return places;
}

/** Lets the editors go to other files. Returns a function that stops it. */
export function setNavigator(session: SessionDocumentName, show: Show) {
  const own = { session, show };
  current = own;
  return () => {
    if (current === own) current = undefined;
  };
}

/** Finds the file that is open with a model. That can have another path by now than the one in its address. */
type FindOpen = (model: editor.ITextModel) => Omit<Place, "range"> | undefined;

/** Where the cursor of an editor is, if that shows a file. */
function findPlace(editor: editor.ICodeEditor, findOpen: FindOpen): Place | undefined {
  const [model, range] = [editor.getModel(), editor.getSelection()];
  const place = model && (findOpen(model) ?? parseUri(model.uri));
  return place && range ? { ...place, range } : undefined;
}

/** Has the editor show another file when something leads to it, such as a definition, and lets the user go back. */
export function registerNavigation(monaco: Monaco, findOpen: FindOpen) {
  monaco.editor.registerEditorOpener({
    openCodeEditor: (source, resource, target) => {
      const open = monaco.editor.getModel(resource);
      const place = (open && findOpen(open)) ?? parseUri(resource);
      if (!place || place.session !== current?.session) return false;
      const from = findPlace(source, findOpen);
      if (from) {
        const { back } = getHistory(from.session);
        back.push(from);
        if (back.length > MAX_PLACES) back.shift();
        getHistory(from.session).forward = [];
      }
      current.show(place.file, toRange(target));
      return true;
    },
  });
}

/** Gives an editor the keys that go back to where the user was before, and forward again. */
export function addNavigationKeys(
  { KeyCode, KeyMod }: Pick<Monaco, "KeyCode" | "KeyMod">,
  editor: editor.IStandaloneCodeEditor,
  findOpen: FindOpen,
) {
  const step = (to: "back" | "forward") => {
    const from = findPlace(editor, findOpen);
    if (!from || from.session !== current?.session) return;
    const places = getHistory(from.session);
    const next = places[to].pop();
    if (!next) return;
    places[to === "back" ? "forward" : "back"].push(from);
    current.show(next.file, next.range);
  };
  const isMac = /mac/i.test(window.navigator.platform);
  // An editor always takes the keys, as the browser would leave the page with them otherwise.
  editor.addAction({
    id: "go-back",
    label: "Go Back",
    keybindings: [isMac ? KeyMod.WinCtrl | KeyCode.Minus : KeyMod.Alt | KeyCode.LeftArrow],
    run: () => step("back"),
  });
  editor.addAction({
    id: "go-forward",
    label: "Go Forward",
    keybindings: [isMac ? KeyMod.WinCtrl | KeyMod.Shift | KeyCode.Minus : KeyMod.Alt | KeyCode.RightArrow],
    run: () => step("forward"),
  });
}

function toRange(target: Parameters<editor.ICodeEditorOpener["openCodeEditor"]>[2]): IRange {
  if (!target) return { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  if ("startLineNumber" in target) return target;
  const { lineNumber, column } = target;
  return { startLineNumber: lineNumber, startColumn: column, endLineNumber: lineNumber, endColumn: column };
}
