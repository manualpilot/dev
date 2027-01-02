import { ActionIcon, Popover, Tooltip } from "@mantine/core";
import { useMergedRef } from "@mantine/hooks";
import { useEffect, useRef, useState } from "react";
import { StatusMark } from "../terminal/StatusMark.tsx";
import { focusView } from "./focus.ts";
import { TabMenu } from "./TabMenu.tsx";
import { TabNameInput } from "./TabNameInput.tsx";
import type { TabActions } from "./useTabActions.tsx";
import type { OpenView } from "./useTabAreas.ts";
import { useViewDrop } from "./useViewDrop.ts";
import { ViewIcon } from "./ViewIcon.tsx";
import { showItem } from "./view-items.ts";
import type { Side } from "./views.tsx";
import "./EdgeBar.css";

/** Where the name of an icon shows, and the field for that. */
const NAME_POSITION = { left: "right", right: "left" } as const;

interface EdgeBarProps {
  side: Side;
  views: readonly OpenView[];
  /** The view that is showing. Undefined while the panel is closed. */
  activeId: string | undefined;
  /** For the icons of tabs. */
  actions: TabActions;
  onSelect: (id: string) => void;
}

/**
 * The fixed bar on the left or right edge, with an icon for each view of the panel on that side. Icons can be dragged
 * into another order or to the other bar. Those that are for a tab can also go to an area with tabs or hover, and have a
 * context menu.
 */
export function EdgeBar({ side, views, activeId, actions, onSelect }: EdgeBarProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const { ref: dragRef, pressed } = useViewDrop("button", listRef);
  const mergedListRef = useMergedRef(listRef, dragRef);
  const [menuOpened, setMenuOpened] = useState(false);

  // With more icons than fit, the active one may be out of sight.
  useEffect(() => {
    if (activeId !== undefined) showItem(listRef.current, activeId);
  }, [activeId]);

  const renderItem = (view: OpenView) => {
    const { id, title, icon, kind, isUnsaved, status, needsUser } = view;
    const active = id === activeId;
    const naming = id === actions.renamedId;
    const label = kind ? `${title} (${kind})` : title;
    const button = (
      // The tooltip would stay behind when its icon is dragged away, and be in the way of the menu and the field.
      <Tooltip label={label} position={NAME_POSITION[side]} disabled={pressed || menuOpened || naming}>
        <ActionIcon
          variant={active ? "filled" : "subtle"}
          color={active ? undefined : "gray"}
          aria-label={label}
          aria-pressed={active}
          onClick={() => onSelect(id)}
        >
          <ViewIcon icon={icon} size={18} onFilled={active} />
        </ActionIcon>
      </Tooltip>
    );
    if (!kind) {
      return (
        <div key={id} className="edge-bar-item" data-view={id}>
          <div className="edge-bar-icon">
            {button}
            {needsUser && <StatusMark className="edge-bar-status" status="blocked" />}
          </div>
        </div>
      );
    }
    return (
      <TabMenu
        key={id}
        title={title}
        disabled={naming}
        onRename={() => actions.startNaming(view)}
        onClose={() => actions.close([view])}
        onReturnFocus={() => focusView(side, id)}
        onChange={setMenuOpened}
      >
        <div className="edge-bar-item" data-view={id}>
          <Popover
            opened={naming}
            position={NAME_POSITION[side]}
            shadow="md"
            withRoles={false}
            transitionProps={{ duration: 0 }}
          >
            <Popover.Target>
              <div className="edge-bar-icon">
                {button}
                {isUnsaved && <span className="edge-bar-unsaved" role="img" aria-label="Not saved" />}
                {status && <StatusMark className="edge-bar-status" status={status} />}
              </div>
            </Popover.Target>
            <Popover.Dropdown p={4} data-view-name={id}>
              <TabNameInput
                tab={view}
                onSave={(name) => actions.saveName(view, name)}
                onClose={() => actions.stopNaming(view)}
              />
            </Popover.Dropdown>
          </Popover>
        </div>
      </TabMenu>
    );
  };

  return (
    <div className="edge-bar" data-side={side} data-view-area={side} data-view-bar>
      <div
        ref={mergedListRef}
        className="edge-bar-icons"
        role="toolbar"
        aria-label={`${side} panel views`}
        aria-orientation="vertical"
        data-view-list="y"
      >
        {views.map(renderItem)}
      </div>
    </div>
  );
}
