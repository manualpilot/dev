import type { FileReference } from "@manualpilot/mp-dev-server/language-servers";
import type { IRange } from "modern-monaco/editor-core";
import { useEffect, useEffectEvent } from "react";
import { flushSync } from "react-dom";
import { toExternalName } from "../files/file-views.ts";
import { loadMonaco } from "../files/monaco.ts";
import { findFile } from "../files/open-files.ts";
import { setPreview } from "../files/previews.ts";
import { focusView } from "../layout/focus.ts";
import { useLatestTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { setNavigator } from "./navigation.ts";

/** Lets the editors show other files of the session that the page has. */
export function CodeNavigation() {
  const { name: session } = useCurrentSession();
  const latestTabs = useLatestTabAreas();

  const show = useEffectEvent((file: FileReference, range: IRange) => {
    const name =
      "path" in file ? (`${session}/${file.path}` as const) : toExternalName(session, file.external);
    // A preview has no lines.
    setPreview(name, false);
    const area = flushSync(() =>
      "path" in file
        ? latestTabs.current.openFile(file.path)
        : latestTabs.current.openExternal(file.external),
    );
    focusView(area);
    loadMonaco().then((monaco) => findFile(monaco, name).select(range));
  });
  useEffect(() => setNavigator(session, (file, range) => show(file, range)), [session]);

  return null;
}
