import { TABS } from "@manualpilot/mp-dev-server/tabs";
import { useEffect } from "react";
import { AppLoaded } from "../AppLoaded.tsx";
import { ConnectionWarning } from "../ConnectionWarning.tsx";
import { SaveBufferContext } from "../files/BufferView.tsx";
import { CurrentSessionProvider, useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useSessions } from "../sessions/useSessions.ts";
import { type Awareness, useSharedDocument, useSharedMap } from "../useSharedDocument.ts";
import { useWorkspaces } from "../workspaces/WorkspacesProvider.tsx";
import { focusView } from "./focus.ts";
import { announcePopOut, closePopOut, type PopOutAddress } from "./pop-out.ts";
import { TabAreasProvider } from "./TabAreas.tsx";
import { useTabActions } from "./useTabActions.tsx";
import { useTabAreas } from "./useTabAreas.ts";
import "./PopOut.css";

/**
 * The page in the window of a hovering tab, which only has its view. While the window is there, the tab does not show
 * anywhere else, and it hovers again after that. The window closes with the tab, or when that stops hovering.
 */
export function PopOut({ address }: { address: PopOutAddress }) {
  const sessions = useSessions();
  const layout = useSharedDocument("layout", sessions.refresh);
  const session = useSharedDocument(address.session);
  const current = sessions.list.find(({ id }) => address.session === `session-${id}`);

  const isClosed = current === undefined;
  useEffect(() => {
    if (isClosed) closePopOut();
  }, [isClosed]);

  if (!layout || !session || !current) return null;
  return (
    <>
      <AppLoaded />
      <CurrentSessionProvider
        name={session.name}
        worktree={current.worktree}
        doc={session.doc}
        status={session.status}
      >
        <TabAreasProvider layout={layout.doc} session={session.doc} awareness={session.awareness}>
          <PoppedOutTab tabKey={address.key} awareness={session.awareness} />
        </TabAreasProvider>
      </CurrentSessionProvider>
      <ConnectionWarning connected={layout.connected && session.connected} />
    </>
  );
}

function PoppedOutTab({ tabKey, awareness }: { tabKey: string; awareness: Awareness | null }) {
  const workspace = useWorkspaces().current.name;
  const { open } = useTabAreas();
  const actions = useTabActions("hovering");
  const places = useSharedMap(useCurrentSession().doc.getMap<{ hovering?: { key: string } }>(TABS));
  const tab = open.hovering.find(({ hovering }) => hovering?.key === tabKey);
  const { id, title } = tab ?? {};

  // The tab itself is only there once its data source is known, if it is for a query.
  const isGone = !Object.values(places).some(({ hovering }) => hovering?.key === tabKey);
  useEffect(() => {
    if (isGone) closePopOut();
  }, [isGone]);

  useEffect(() => {
    if (awareness) announcePopOut(awareness, tabKey);
  }, [awareness, tabKey]);

  useEffect(() => {
    if (title !== undefined) document.title = `${title} - ${workspace}`;
  }, [title, workspace]);

  // It is another one after a buffer is saved.
  useEffect(() => {
    if (id !== undefined) focusView("hovering");
  }, [id]);

  return (
    <main className="pop-out" data-view-area="hovering">
      {tab && (
        <SaveBufferContext key={tab.id} value={() => actions.save(tab)}>
          {tab.content}
        </SaveBufferContext>
      )}
      {actions.modals}
    </main>
  );
}
