import { ActionIcon, Tooltip } from "@mantine/core";
import { useMergedRef } from "@mantine/hooks";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { ICON_DRAG, useViewDrag } from "./useViewDrag.ts";
import type { IconView, Side } from "./views.tsx";
import "./EdgeBar.css";

const TOOLTIP_POSITION = { left: "right", right: "left" } as const;

interface EdgeBarProps {
  side: Side;
  views: readonly IconView[];
  /** The view that is showing, or null while the panel is closed. */
  activeId: string | null;
  onSelect: (id: string) => void;
  /** Called when an icon is dropped in a place in either bar, counted without the icon itself. */
  onMove: (id: string, side: Side, index: number) => void;
}

/**
 * The fixed bar on the left or right edge, with an icon for each view of the panel on that side. Icons can be
 * dragged into another order or to the other bar.
 */
export function EdgeBar({ side, views, activeId, onSelect, onMove }: EdgeBarProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const { ref: dragRef, pressed } = useViewDrag(ICON_DRAG, listRef, (drop) => {
    flushSync(() => onMove(drop.id, drop.area, drop.index));
    // In the other bar it is a new element, without the focus that the old one had.
    const item = drop.list.querySelector(`[data-view="${CSS.escape(drop.id)}"]`);
    item?.querySelector("button")?.focus({ preventScroll: true });
  });
  const mergedListRef = useMergedRef(listRef, dragRef);

  return (
    <div className="edge-bar" data-side={side} data-view-area={side}>
      <div
        ref={mergedListRef}
        className="edge-bar-icons"
        role="toolbar"
        aria-label={`${side} panel views`}
        aria-orientation="vertical"
      >
        {views.map(({ id, title, icon: Icon }) => {
          const active = id === activeId;
          return (
            <div key={id} className="edge-bar-item" data-view={id}>
              {/* The tooltip would stay behind when its icon is dragged away. */}
              <Tooltip label={title} position={TOOLTIP_POSITION[side]} disabled={pressed}>
                <ActionIcon
                  variant={active ? "filled" : "subtle"}
                  color={active ? undefined : "gray"}
                  aria-label={title}
                  aria-pressed={active}
                  onClick={() => onSelect(id)}
                >
                  <Icon size={18} />
                </ActionIcon>
              </Tooltip>
            </div>
          );
        })}
      </div>
    </div>
  );
}
