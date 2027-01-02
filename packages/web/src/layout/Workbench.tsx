import { ActionIcon, CloseButton, Loader, Splitter, Tooltip } from "@mantine/core";
import type { SplitterPaneSize } from "@mantine/hooks";
import { IconLayoutBottombar } from "@tabler/icons-react";
import { type ReactNode, useRef } from "react";
import { flushSync } from "react-dom";
import type { Doc } from "yjs";
import { AppLoaded } from "../AppLoaded.tsx";
import { ConnectionWarning } from "../ConnectionWarning.tsx";
import { SaveBufferContext } from "../files/BufferView.tsx";
import { CurrentSessionProvider } from "../sessions/CurrentSession.tsx";
import { SessionBar } from "../sessions/SessionBar.tsx";
import { useSessions } from "../sessions/useSessions.ts";
import { useSharedDocument } from "../useSharedDocument.ts";
import { EdgeBar } from "./EdgeBar.tsx";
import { focusView } from "./focus.ts";
import { HoveringBar } from "./HoveringBar.tsx";
import { HoveringTabs } from "./HoveringTabs.tsx";
import { Panel, PanelContent } from "./Panel.tsx";
import { splitterProps } from "./splitter.ts";
import { TabAreasProvider } from "./TabAreas.tsx";
import { TopMenu } from "./TopMenu.tsx";
import { type PanelName, usePanels } from "./usePanels.ts";
import { useTabActions } from "./useTabActions.tsx";
import { useTabAreas } from "./useTabAreas.ts";
import { ViewTabs } from "./ViewTabs.tsx";
import type { Side } from "./views.tsx";
import "./Workbench.css";

/**
 * The panes of the panels, next to the one with the main section. Panels have fixed pixel sizes; the main section
 * is the flexible pane and takes whatever is left.
 */
const COLUMNS = [
  { name: "left", pane: 0 },
  { name: "right", pane: 2 },
] as const;
const ROWS = [{ name: "bottom", pane: 1 }] as const;

/**
 * The application frame: a fixed bar on each edge of the page, and inside them the main section with
 * left, right and bottom panels. The icons in the left and right bars pick the view their panel shows,
 * and the active one closes it. They can be dragged into another order or from one bar to the other, which
 * takes the view along. A bar without icons has no panel until it gets one again. The main section and the bottom
 * panel have tabs instead, which can be opened, closed, and dragged in the same way. A tab can also be dragged to a side
 * panel, where it is an icon, and back. A side panel that is closed opens for what is dragged there. The main section
 * itself is always open; the bottom panel has a close button, and an icon in the main section reopens it.
 * Panels resize by dragging their edge, and collapse when dragged shut. A tab that is not dropped on a bar or a row of tabs
 * hovers on top of all this, between the bars. The bottom bar has an icon for each of those.
 *
 * The top bar has the sessions of the workspace, each with its own tabs and panels. The icons that are not for a tab are
 * the same in all of them. The server keeps all this, and it is the same in every browser. Nothing shows until the
 * server has sent it. While it switches to another session, the one before stays, behind a loader.
 */
export function Workbench({ children }: { children: ReactNode }) {
  const sessions = useSessions();
  // Other windows can change the sessions too.
  const layout = useSharedDocument("layout", sessions.refresh);
  const session = useSharedDocument(`session-${sessions.current.id}`);
  if (!layout || !session) return null;

  return (
    <div className="workbench">
      <AppLoaded />
      <header className="workbench-header">
        <TopMenu />
        <SessionBar {...sessions} />
      </header>

      {/* The key keeps what is going on in one session from carrying over to the next. */}
      <CurrentSessionProvider
        key={session.doc.guid}
        name={session.name}
        // While it switches, this can still be the session before.
        worktree={sessions.list.find(({ id }) => session.name === `session-${id}`)?.worktree}
        doc={session.doc}
        status={session.status}
      >
        <TabAreasProvider layout={layout.doc} session={session.doc} awareness={session.awareness}>
          <Middle session={session.doc} inert={!session.live}>
            {children}
          </Middle>
        </TabAreasProvider>
      </CurrentSessionProvider>
      {!session.live && (
        <div className="workbench-loading" role="status" aria-label="Loading session">
          <Loader />
        </div>
      )}

      <ConnectionWarning connected={layout.connected && session.connected} />
    </div>
  );
}

interface MiddleProps {
  session: Doc;
  /** For when the session is about to be replaced by another. */
  inert: boolean;
  children: ReactNode;
}

/** Everything below the top bar. */
function Middle({ session, inert, children }: MiddleProps) {
  const closeBottomRef = useRef<HTMLButtonElement>(null);
  const openBottomRef = useRef<HTMLButtonElement>(null);

  const tabs = useTabAreas();
  const sideActions = { left: useTabActions("left"), right: useTabActions("right") };
  const hoveringActions = useTabActions("hovering");
  const { panels, update, resetSize } = usePanels(session);
  // A side panel without views takes up no room, but keeps its size for when it has one again.
  const toColumn = (side: Side) => toPixels(panels[side].open && tabs.active[side] ? panels[side].size : 0);
  const columns: SplitterPaneSize[] = [toColumn("left"), "100%", toColumn("right")];
  const rows: SplitterPaneSize[] = ["100%", toPixels(panels.bottom.open ? panels.bottom.size : 0)];

  /** The panel whose edge is being dragged, with its size and those of all panes next to it from before that. */
  const dragRef = useRef<{ name: PanelName; size: number; sizes: SplitterPaneSize[] }>(null);
  const startDrag = (name: PanelName, sizes: SplitterPaneSize[]) => {
    dragRef.current = { name, size: panels[name].size, sizes };
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  // During a drag, the splitter calls this as it was in an earlier render, so then it only uses the ref.
  const resize = (
    panes: typeof COLUMNS | typeof ROWS,
    sizesBefore: SplitterPaneSize[],
    sizes: SplitterPaneSize[],
  ) => {
    const drag = dragRef.current;
    for (const { name, pane } of panes) {
      const size = sizes[pane];
      const before = (drag?.sizes ?? sizesBefore)[pane];
      if (name === drag?.name) {
        // One that is dragged shut opens again as it was before.
        update(name, isOpen(size) ? { open: true, size: toNumber(size) } : { open: false, size: drag.size });
      } else if (size !== before) {
        // The keyboard also opens a panel at the size that it had. Another browser can change the panel that is
        // not dragged, so that one is left alone.
        update(name, isOpen(size) && isOpen(before) ? { size: toNumber(size) } : { open: isOpen(size) });
      }
    }
  };

  // The button that was clicked goes away, so the focus moves to the one that undoes it.
  const closeBottom = () => {
    flushSync(() => update("bottom", { open: false }));
    openBottomRef.current?.focus();
  };
  const openBottom = () => {
    flushSync(() => update("bottom", { open: true }));
    closeBottomRef.current?.focus();
  };

  const renderSideBar = (side: Side) => {
    const shownId = panels[side].open ? tabs.active[side]?.id : undefined;
    const select = (id: string) => {
      const open = id !== shownId;
      flushSync(() =>
        session.transact(() => {
          tabs.select(side, id);
          update(side, { open });
        }),
      );
      if (open) focusView(side, id);
    };
    return (
      <EdgeBar
        side={side}
        views={tabs.open[side]}
        activeId={shownId}
        actions={sideActions[side]}
        onSelect={select}
      />
    );
  };

  const renderSidePanel = (side: Side, label: string) => {
    const view = tabs.active[side];
    // The key keeps one view's scroll position and state from carrying over to the next.
    return (
      <Panel label={label} side={side}>
        {view && (
          <PanelContent key={view.id} title={view.title} action={view.action} fills={view.kind !== undefined}>
            <SaveBufferContext value={() => sideActions[side].save(view)}>{view.content}</SaveBufferContext>
          </PanelContent>
        )}
      </Panel>
    );
  };

  return (
    <>
      <div className="workbench-middle" inert={inert}>
        {renderSideBar("left")}

        <div className="workbench-content">
          <Splitter
            {...splitterProps}
            className="workbench-columns"
            sizes={columns}
            onSizeChange={(sizes) => resize(COLUMNS, columns, sizes)}
            onResizeStart={(handle) => startDrag(handle === 0 ? "left" : "right", columns)}
            onResizeEnd={endDrag}
            getHandleProps={(handle) => {
              const side = handle === 0 ? "left" : "right";
              return {
                "aria-label": `Resize ${side} panel`,
                disabled: !tabs.active[side],
                onDoubleClick: () => resetSize(side),
              };
            }}
          >
            <Splitter.Pane
              defaultSize={toPixels(panels.left.size)}
              min="180px"
              max="50%"
              collapsible
              collapseThreshold="100px"
            >
              {renderSidePanel("left", "Left panel")}
            </Splitter.Pane>

            <Splitter.Pane className="workbench-center" defaultSize="100%" min="160px">
              <Splitter
                {...splitterProps}
                orientation="vertical"
                h="100%"
                sizes={rows}
                onSizeChange={(sizes) => resize(ROWS, rows, sizes)}
                onResizeStart={() => startDrag("bottom", rows)}
                onResizeEnd={endDrag}
                getHandleProps={() => ({
                  "aria-label": "Resize bottom panel",
                  onDoubleClick: () => resetSize("bottom"),
                })}
              >
                <Splitter.Pane className="workbench-top" defaultSize="100%" min="80px">
                  <main className="workbench-main">
                    {children}
                    {!panels.bottom.open && (
                      <Tooltip label="Open bottom panel" position="left">
                        <ActionIcon
                          ref={openBottomRef}
                          className="workbench-reopen"
                          variant="default"
                          aria-label="Open bottom panel"
                          onClick={openBottom}
                        >
                          <IconLayoutBottombar size={18} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </main>
                </Splitter.Pane>
                <Splitter.Pane
                  defaultSize={toPixels(panels.bottom.size)}
                  min="100px"
                  max="80%"
                  collapsible
                  collapseThreshold="60px"
                >
                  <Panel label="Bottom panel">
                    <ViewTabs
                      area="bottom"
                      label="Bottom panel views"
                      action={
                        <CloseButton
                          ref={closeBottomRef}
                          aria-label="Close bottom panel"
                          onClick={closeBottom}
                        />
                      }
                    />
                  </Panel>
                </Splitter.Pane>
              </Splitter>
            </Splitter.Pane>

            <Splitter.Pane
              defaultSize={toPixels(panels.right.size)}
              min="180px"
              max="50%"
              collapsible
              collapseThreshold="100px"
            >
              {renderSidePanel("right", "Right panel")}
            </Splitter.Pane>
          </Splitter>
          <HoveringTabs actions={hoveringActions} />
        </div>

        {renderSideBar("right")}
        {sideActions.left.modals}
        {sideActions.right.modals}
      </div>

      <footer className="workbench-footer" inert={inert}>
        {tabs.open.hovering.length > 0 && <HoveringBar actions={hoveringActions} />}
      </footer>
      {hoveringActions.modals}
    </>
  );
}

function toNumber(size: SplitterPaneSize | undefined) {
  return Number.parseFloat(String(size));
}

function toPixels(size: number) {
  return `${size}px` as const;
}

function isOpen(size: SplitterPaneSize | undefined) {
  return toNumber(size) > 0;
}
