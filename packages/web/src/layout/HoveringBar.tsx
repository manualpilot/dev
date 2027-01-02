import { Button } from "@mantine/core";
import { useMergedRef, useWindowEvent } from "@mantine/hooks";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { StatusMark } from "../terminal/StatusMark.tsx";
import { focusView } from "./focus.ts";
import { isCovered } from "./hovering.ts";
import { TabMenu } from "./TabMenu.tsx";
import { TabNameInput } from "./TabNameInput.tsx";
import type { TabActions } from "./useTabActions.tsx";
import { type OpenView, useTabAreas } from "./useTabAreas.ts";
import { useViewDrop } from "./useViewDrop.ts";
import { ViewIcon } from "./ViewIcon.tsx";
import { showItem } from "./view-items.ts";
import "./HoveringBar.css";

/**
 * The icons of the hovering tabs with their names, in the bottom bar. A click minimizes the tab, or brings it back. They can
 * be dragged into another order, to another area or onto the page, and have a context menu. The one of the tab that has the
 * focus stands out.
 */
export function HoveringBar({ actions }: { actions: TabActions }) {
  const listRef = useRef<HTMLDivElement>(null);
  const { ref: dragRef } = useViewDrop("button", listRef);
  const mergedListRef = useMergedRef(listRef, dragRef);
  const tabs = useTabAreas();
  const open = tabs.open.hovering;
  const activeId = tabs.active.hovering?.id;
  const focusedId = useFocusedTab();

  // With more of them than fit, the one in front may be out of sight.
  useEffect(() => {
    if (activeId !== undefined) showItem(listRef.current, activeId);
  }, [activeId]);

  const toggle = ({ id, hovering }: OpenView) => {
    // One that is behind another comes to the front first, as the user may not see it.
    if (!hovering?.isPoppedOut && !hovering?.isMinimized && !isCovered(id)) {
      return tabs.changeHovering(id, { isMinimized: true });
    }
    flushSync(() => tabs.reveal(id, "hovering"));
    if (!hovering?.isPoppedOut) focusView("hovering", id);
  };

  const renderItem = (tab: OpenView) => {
    const { id, title, icon, isUnsaved, status } = tab;
    const shows = tabs.shown.includes(id);
    const naming = id === actions.renamedId;
    return (
      <TabMenu
        key={id}
        title={title}
        disabled={naming}
        onRename={() => actions.startNaming(tab)}
        onClose={() => actions.close([tab])}
        onReturnFocus={() => focusView("hovering", id)}
      >
        <div className="hovering-bar-item" data-view={id} data-focused={id === focusedId || undefined}>
          {naming ? (
            <div className="hovering-bar-name" data-view-name={id}>
              <ViewIcon icon={icon} size={16} />
              <TabNameInput
                tab={tab}
                onSave={(name) => actions.saveName(tab, name)}
                onClose={() => actions.stopNaming(tab)}
              />
            </div>
          ) : (
            <Button
              classNames={{ root: "hovering-bar-button", label: "hovering-bar-label" }}
              size="compact-sm"
              variant={shows ? "filled" : "subtle"}
              color={shows ? undefined : "gray"}
              leftSection={<ViewIcon icon={icon} size={16} onFilled={shows} />}
              aria-pressed={shows}
              onClick={() => toggle(tab)}
            >
              {title}
            </Button>
          )}
          {isUnsaved && <span className="hovering-bar-mark" role="img" aria-label="Not saved" />}
          {status && <StatusMark className="hovering-bar-mark" status={status} />}
        </div>
      </TabMenu>
    );
  };

  return (
    <div className="hovering-bar" data-view-area="hovering" data-view-bar>
      <div
        ref={mergedListRef}
        className="hovering-bar-list"
        role="toolbar"
        aria-label="Hovering tabs"
        data-view-list="x"
      >
        {open.map(renderItem)}
      </div>
    </div>
  );
}

/** Finds out which of the hovering tabs on the page has the focus, by its id. */
function useFocusedTab() {
  const [id, setId] = useState<string>();
  const update = () => setId(document.activeElement?.closest<HTMLElement>(".hovering-tab")?.dataset.hovering);

  // There may be no event when a tab goes away with the focus, or gets another id. Each of these renders the bar.
  useEffect(update);
  useWindowEvent("focusin", update);
  useWindowEvent("focusout", update);
  return id;
}
