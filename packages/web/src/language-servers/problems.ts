import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import type { FileProblem } from "@manualpilot/mp-dev-server/language-servers";
import type { editor } from "modern-monaco/editor-core";
import type { Text as SharedText } from "yjs";
import type { Monaco } from "../files/monaco.ts";
import { toEditorRange, toUri } from "./places.ts";
import { findRange } from "./shared-places.ts";

/** Whose marks these are, for the editor. */
const OWNER = "language-server";

/** Marks what a language server has found in a text. The marks go along with the text from then on. */
export function markProblems(
  monaco: Monaco,
  model: editor.ITextModel,
  text: SharedText,
  session: SessionDocumentName,
  problems: readonly FileProblem[],
) {
  const { MarkerSeverity, MarkerTag } = monaco;
  const severities = [MarkerSeverity.Error, MarkerSeverity.Warning, MarkerSeverity.Info, MarkerSeverity.Hint];
  const markers = problems.flatMap((problem): editor.IMarkerData[] => {
    const range = findRange(model, text, problem);
    if (!range) return [];
    const { message, severity, source, code, link, isUnnecessary, isDeprecated, related } = problem;
    return [
      {
        ...range,
        message,
        severity: severities[severity - 1] ?? MarkerSeverity.Error,
        source,
        code: code !== undefined && link ? { value: code, target: monaco.Uri.parse(link) } : code,
        tags: [
          ...(isUnnecessary ? [MarkerTag.Unnecessary] : []),
          ...(isDeprecated ? [MarkerTag.Deprecated] : []),
        ],
        relatedInformation: related?.map(({ place: { file, range }, message }) => ({
          ...toEditorRange(range),
          resource: toUri(monaco, session, file),
          message,
        })),
      },
    ];
  });
  monaco.editor.setModelMarkers(model, OWNER, markers);
}
