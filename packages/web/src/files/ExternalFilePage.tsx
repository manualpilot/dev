import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { TextView } from "./FileView.tsx";
import { toExternalName } from "./file-views.ts";
import { findLanguage } from "./languages.ts";
import { PageWithBar } from "./PageWithBar.tsx";
import { toName } from "./paths.ts";

/** The editor with a file outside of the worktree, which can only be read, below its whole path. */
export function ExternalFilePage({ path, title }: { path: string; title: string }) {
  const { name: session } = useCurrentSession();
  return (
    <PageWithBar label={path} actions={null}>
      <TextView name={toExternalName(session, path)} title={title} language={findLanguage(toName(path))} />
    </PageWithBar>
  );
}
