import { Tabs } from "@mantine/core";
import { useMergedRef } from "@mantine/hooks";
import { type ReactNode, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { SaveBufferContext } from "../files/BufferView.tsx";
import { focusView } from "./focus.ts";
import { NewTab } from "./NewTab.tsx";
import { useTabActions } from "./useTabActions.tsx";
import { useTabAreas } from "./useTabAreas.ts";
import { useViewDrop } from "./useViewDrop.ts";
import { ViewTab } from "./ViewTab.tsx";
import { showItem } from "./view-items.ts";
import type { TabArea } from "./views.tsx";
import "./ViewTabs.css";

interface ViewTabsProps {
  area: TabArea;
  /** Names the group of tabs. */
  label: string;
  /** Goes at the right end of the row of tabs. */
  action?: ReactNode;
}

/**
 * A row of tabs and the view they pick, filling the parent. Tabs can be dragged into another order or to
 * another area, or hover where they are dropped anywhere else. They can be renamed with a double click, and closed, also
 * with the middle button of the mouse. Their context menu does that too, and closes several at once. After them there is
 * room for a new one. Without any tabs, there is no view.
 */
export function ViewTabs({ area, label, action }: ViewTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabs = useTabAreas();
  const actions = useTabActions(area);
  const open = tabs.open[area];
  const active = tabs.active[area];
  const activeId = active?.id;

  // Not the close button.
  const { ref: dragRef } = useViewDrop('[role="tab"]', listRef);
  const mergedListRef = useMergedRef(listRef, dragRef);

  // With more tabs than fit, the active one may be out of sight, also after it gets a longer name.
  // biome-ignore lint/correctness/useExhaustiveDependencies(active?.title): The tab has another width with it.
  useEffect(() => {
    if (activeId !== undefined) showItem(listRef.current, activeId);
  }, [activeId, active?.title]);

  const addTerminal = () => {
    flushSync(() => tabs.addTerminal(area));
    focusView(area);
  };
  const addBuffer = () => {
    flushSync(() => tabs.addBuffer());
    focusView(area);
  };

  return (
    <Tabs
      className="view-tabs"
      data-view-area={area}
      value={activeId ?? null}
      onChange={(id) => {
        // The view has to be there for the click, which comes after this.
        if (id && id !== activeId) flushSync(() => tabs.select(area, id));
      }}
    >
      <div className="view-tabs-header" data-view-bar>
        <Tabs.List ref={mergedListRef} aria-label={label} data-view-list="x">
          {open.map((tab) => (
            <ViewTab
              key={tab.id}
              tab={tab}
              active={tab.id === activeId}
              isOnly={open.length === 1}
              naming={tab.id === actions.renamedId}
              onFocusView={() => focusView(area)}
              onStartNaming={() => actions.startNaming(tab)}
              onSaveName={(name) => actions.saveName(tab, name)}
              onStopNaming={() => actions.stopNaming(tab)}
              onClose={() => actions.close([tab])}
              onCloseAll={() => actions.close(open)}
              onCloseOthers={() => actions.close(open.filter(({ id }) => id !== tab.id))}
            />
          ))}
        </Tabs.List>
        <NewTab onAddTerminal={addTerminal} onAddBuffer={area === "main" ? addBuffer : undefined}>
          {action && <div className="view-tabs-action">{action}</div>}
        </NewTab>
      </div>

      {/* The key keeps one view's scroll position from carrying over to the next. */}
      <div key={activeId} className="view-tabs-body">
        {active && (
          <Tabs.Panel value={active.id} h="100%">
            <SaveBufferContext value={() => actions.save(active)}>{active.content}</SaveBufferContext>
          </Tabs.Panel>
        )}
      </div>

      {actions.modals}
    </Tabs>
  );
}
