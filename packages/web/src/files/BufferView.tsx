import type { BufferId } from "@manualpilot/mp-dev-server/documents";
import { createContext, useContext } from "react";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { TextView } from "./FileView.tsx";

/** Asks where to save the buffer that shows. */
export const SaveBufferContext = createContext<(() => void) | undefined>(undefined);

/** The editor with a buffer of the session, which is like a file, but not in the worktree yet. */
export function BufferView({ id, title }: { id: BufferId; title: string }) {
  const save = useContext(SaveBufferContext);
  return <TextView name={`${useCurrentSession().name}:${id}`} title={title} onSave={save} />;
}
