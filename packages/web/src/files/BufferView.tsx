import type { BufferId } from "@manualpilot/mp-dev-server/documents";
import { createContext, useContext } from "react";
import { useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { PLAIN_TEXT } from "./languages.ts";
import { TextPage } from "./TextPage.tsx";

/** Asks where to save the buffer that shows. */
export const SaveBufferContext = createContext<(() => void) | undefined>(undefined);

interface BufferViewProps {
  id: BufferId;
  title: string;
  /** The one that was picked for it, if any. */
  language?: string;
}

/** The editor with a buffer of the session, which is like a file, but not in the worktree yet. */
export function BufferView({ id, title, language = PLAIN_TEXT }: BufferViewProps) {
  const save = useContext(SaveBufferContext);
  const { setLanguage } = useTabAreas();
  return (
    <TextPage
      name={`${useCurrentSession().name}:${id}`}
      title={title}
      label={title}
      language={language}
      onPickLanguage={(picked) => setLanguage(id, picked === PLAIN_TEXT ? undefined : picked)}
      onSave={save}
    />
  );
}
