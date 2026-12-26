import { ActionIcon, CloseButton, Tabs, Tooltip } from "@mantine/core";
import { useMergedRef } from "@mantine/hooks";
import { IconPlus } from "@tabler/icons-react";
import { type ReactNode, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useTabAreas } from "./TabAreas.tsx";
import { TAB_DRAG, useViewDrag } from "./useViewDrag.ts";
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
 * another area, and closed. The button after them opens a new one. Without any tabs, there is no view.
 */
export function ViewTabs({ area, label, action }: ViewTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const newTabRef = useRef<HTMLButtonElement>(null);
  const tabs = useTabAreas();
  const open = tabs.open[area];
  const active = tabs.active[area];
  const activeId = active?.id;

  const { ref: dragRef } = useViewDrag(TAB_DRAG, listRef, (drop) => {
    flushSync(() => tabs.move(drop.id, drop.area, drop.index));
    // The tab was in view during the drag, but the place it went to may not be. In another area it is a
    // new element, without the focus that the old one had.
    showTab(drop.list, drop.id)?.querySelector<HTMLElement>('[role="tab"]')?.focus({ preventScroll: true });
  });
  const mergedListRef = useMergedRef(listRef, dragRef);

  // With more tabs than fit, the active one may be out of sight.
  useEffect(() => {
    if (activeId !== undefined) showTab(listRef.current, activeId);
  }, [activeId]);

  const close = (id: string) => {
    flushSync(() => tabs.close(id));
    // The button that was clicked is gone, so the focus moves to a tab that is still there, if any.
    const buttons = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const target =
      buttons.find((button) => button.ariaSelected === "true") ?? buttons[0] ?? newTabRef.current;
    target?.focus({ preventScroll: true });
  };

  return (
    <Tabs
      className="view-tabs"
      data-view-area={area}
      value={activeId ?? null}
      onChange={(id) => {
        if (id && id !== activeId) tabs.select(area, id);
      }}
    >
      <div className="view-tabs-header">
        <Tabs.List ref={mergedListRef} aria-label={label}>
          {open.map(({ id, title }) => (
            // The close button is next to the tab, as a button cannot be inside another one.
            <div key={id} className="view-tabs-tab" data-view={id} data-active={id === activeId || undefined}>
              <Tabs.Tab value={id}>{title}</Tabs.Tab>
              <CloseButton
                className="view-tabs-close"
                size={18}
                iconSize={14}
                aria-label={`Close ${title}`}
                // Like the tabs themselves, only the active one is a stop for the Tab key.
                tabIndex={id === activeId ? 0 : -1}
                onClick={() => close(id)}
              />
            </div>
          ))}
        </Tabs.List>
        <div className="view-tabs-rest">
          <Tooltip label="New tab">
            <ActionIcon
              ref={newTabRef}
              variant="subtle"
              color="gray"
              aria-label="New tab"
              onClick={() => tabs.add(area)}
            >
              <IconPlus size={16} />
            </ActionIcon>
          </Tooltip>
          {action && <div className="view-tabs-action">{action}</div>}
        </div>
      </div>

      {/* The key keeps one view's scroll position from carrying over to the next. */}
      <div key={activeId} className="view-tabs-body">
        {active && (
          <Tabs.Panel value={active.id} h="100%">
            {active.content}
          </Tabs.Panel>
        )}
      </div>
    </Tabs>
  );
}

/**
 * Scrolls the list to a tab, and returns it. Not scrollIntoView, which would also scroll the elements around
 * the list.
 */
function showTab(list: HTMLElement | null, id: string) {
  const tab = list?.querySelector(`[data-view="${CSS.escape(id)}"]`);
  if (!list || !tab) return null;
  const [outer, inner] = [list.getBoundingClientRect(), tab.getBoundingClientRect()];
  if (inner.left < outer.left) list.scrollLeft += inner.left - outer.left;
  else if (inner.right > outer.right) list.scrollLeft += inner.right - outer.right;
  return tab;
}
