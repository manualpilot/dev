import { ActionIcon, CloseButton, Splitter, Tooltip } from "@mantine/core";
import { type SplitterPaneSize, type UseSplitterReturnValue, useLocalStorage } from "@mantine/hooks";
import { IconLayoutBottombar } from "@tabler/icons-react";
import { type ReactNode, useRef } from "react";
import { flushSync } from "react-dom";
import { EdgeBar } from "./EdgeBar.tsx";
import { Panel, PanelContent } from "./Panel.tsx";
import { TopMenu } from "./TopMenu.tsx";
import { useSideViews } from "./useSideViews.ts";
import { ViewTabs } from "./ViewTabs.tsx";
import type { Side } from "./views.tsx";
import "./Workbench.css";

// Panels have fixed pixel sizes; the main section is the flexible pane and takes whatever is left.
const COLUMNS = ["260px", "100%", "300px"] as const;
const ROWS = ["100%", "220px"] as const;
const LEFT = 0;
const RIGHT = 2;
const BOTTOM = 1;

const splitterProps = {
  lineSize: 1,
  handleColor: "var(--mantine-color-default-border)",
  withHandle: false,
  step: "16px",
  shiftStep: "64px",
  // The built-in reset scales by the ratio of the defaults, which is wrong next to a flexible pane.
  resetOnDoubleClick: false,
  classNames: { pane: "workbench-pane", handle: "workbench-handle" },
} as const;

/**
 * The application frame: a fixed bar on each edge of the page, and inside them the main section with
 * left, right and bottom panels. The icons in the left and right bars pick the view their panel shows,
 * and the active one closes it. They can be dragged into another order or from one bar to the other, which
 * takes the view along. A bar without icons has no panel until it gets one again. The main section and the bottom panel have tabs instead, which can be opened,
 * closed, and dragged in the same way. The main section itself is always open; the bottom panel has a close
 * button, and an icon in the main section reopens it.
 * Panels resize by dragging their edge, collapse when dragged shut, and survive a reload as they were.
 */
export function Workbench({ children }: { children: ReactNode }) {
  const [columns, setColumns] = usePersistedSizes("develop:columns", COLUMNS);
  const [rows, setRows] = usePersistedSizes("develop:rows", ROWS);
  const columnsRef = useRef<UseSplitterReturnValue>(null);
  const rowsRef = useRef<UseSplitterReturnValue>(null);
  const closeBottomRef = useRef<HTMLButtonElement>(null);
  const openBottomRef = useRef<HTMLButtonElement>(null);

  const sideViews = useSideViews();

  // A side panel without views takes up no room, but keeps its size for when it has one again.
  const isEmpty = (column: number) =>
    (column === LEFT && !sideViews.active.left) || (column === RIGHT && !sideViews.active.right);
  const shownColumns = columns.map((size, i) => (isEmpty(i) ? "0px" : size));

  const panels = {
    left: { open: isOpen(columns[LEFT]), toggle: () => columnsRef.current?.toggleCollapse(LEFT) },
    right: { open: isOpen(columns[RIGHT]), toggle: () => columnsRef.current?.toggleCollapse(RIGHT) },
    bottom: { open: isOpen(rows[BOTTOM]), toggle: () => rowsRef.current?.toggleCollapse(BOTTOM) },
  };

  // The button that was clicked goes away, so the focus moves to the one that undoes it.
  const closeBottom = () => {
    flushSync(panels.bottom.toggle);
    openBottomRef.current?.focus();
  };
  const openBottom = () => {
    flushSync(panels.bottom.toggle);
    closeBottomRef.current?.focus();
  };

  const renderSideBar = (side: Side) => {
    const { open, toggle } = panels[side];
    const activeId = (open && sideViews.active[side]?.id) || null;
    return (
      <EdgeBar
        side={side}
        views={sideViews.views[side]}
        activeId={activeId}
        onSelect={(id) => {
          sideViews.select(side, id);
          if (!open || id === activeId) toggle();
        }}
        onMove={sideViews.move}
      />
    );
  };

  const renderSidePanel = (side: Side, label: string) => {
    const view = sideViews.active[side];
    // The key keeps one view's scroll position and state from carrying over to the next.
    return (
      <Panel label={label}>
        {view && (
          <PanelContent key={view.id} title={view.title}>
            {view.content}
          </PanelContent>
        )}
      </Panel>
    );
  };

  return (
    <div className="workbench">
      <header className="workbench-header">
        <TopMenu />
      </header>

      <div className="workbench-middle">
        {renderSideBar("left")}

        <Splitter
          {...splitterProps}
          className="workbench-columns"
          splitterRef={columnsRef}
          sizes={shownColumns}
          onSizeChange={(sizes) =>
            setColumns(sizes.map((size, i) => (isEmpty(i) ? (columns[i] ?? size) : size)))
          }
          getHandleProps={(handle) => {
            const panel = handle === 0 ? LEFT : RIGHT;
            return {
              "aria-label": panel === LEFT ? "Resize left panel" : "Resize right panel",
              disabled: isEmpty(panel),
              onDoubleClick: () => setColumns(resetSize(columns, COLUMNS, panel)),
            };
          }}
        >
          <Splitter.Pane
            defaultSize={COLUMNS[LEFT]}
            min="180px"
            max="50%"
            collapsible
            collapseThreshold="100px"
          >
            {renderSidePanel("left", "Left panel")}
          </Splitter.Pane>

          <Splitter.Pane defaultSize={COLUMNS[1]} min="160px">
            <Splitter
              {...splitterProps}
              orientation="vertical"
              h="100%"
              splitterRef={rowsRef}
              sizes={rows}
              onSizeChange={setRows}
              getHandleProps={() => ({
                "aria-label": "Resize bottom panel",
                onDoubleClick: () => setRows(resetSize(rows, ROWS, BOTTOM)),
              })}
            >
              <Splitter.Pane defaultSize={ROWS[0]} min="80px">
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
                defaultSize={ROWS[BOTTOM]}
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
            defaultSize={COLUMNS[RIGHT]}
            min="180px"
            max="50%"
            collapsible
            collapseThreshold="100px"
          >
            {renderSidePanel("right", "Right panel")}
          </Splitter.Pane>
        </Splitter>

        {renderSideBar("right")}
      </div>

      <footer className="workbench-footer" />
    </div>
  );
}

function usePersistedSizes(key: string, defaults: readonly SplitterPaneSize[]) {
  const [saved, setSizes] = useLocalStorage<SplitterPaneSize[]>({
    key,
    defaultValue: [...defaults],
    getInitialValueInEffect: false,
  });
  // Sizes saved when there were more or fewer panes do not fit.
  const sizes = saved.length === defaults.length ? saved : [...defaults];
  return [sizes, setSizes] as const;
}

function isOpen(size: SplitterPaneSize | undefined) {
  return Number.parseFloat(String(size)) > 0;
}

function resetSize(sizes: SplitterPaneSize[], defaults: readonly SplitterPaneSize[], index: number) {
  return sizes.map((size, i) => (i === index ? (defaults[i] ?? size) : size));
}
