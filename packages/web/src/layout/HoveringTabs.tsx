import { ActionIcon, CloseButton, Text } from "@mantine/core";
import { IconExternalLink, IconMinus, IconSquare, IconSquares } from "@tabler/icons-react";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { SaveBufferContext } from "../files/BufferView.tsx";
import { StatusMark } from "../terminal/StatusMark.tsx";
import { focusBarItem, focusView } from "./focus.ts";
import { EDGES, toStyle } from "./hovering.ts";
import { useHoveringDrag } from "./useHoveringDrag.ts";
import type { TabActions } from "./useTabActions.tsx";
import { type OpenView, useTabAreas } from "./useTabAreas.ts";
import { useLanding } from "./useViewDrop.ts";
import { ViewIcon } from "./ViewIcon.tsx";
import "./HoveringTabs.css";

const FILLED = { left: 0, top: 0, width: "100%", height: "100%" };

/** The hovering tabs that show, on top of everything between the bars on the edges of the page. */
export function HoveringTabs({ actions }: { actions: TabActions }) {
  const { open } = useTabAreas();
  // The order in the page stays the same when they move in the bottom bar, as an element that moves loses the focus.
  const tabs = open.hovering.toSorted((a, b) => (a.hovering?.key ?? "").localeCompare(b.hovering?.key ?? ""));
  return (
    <div className="hovering-tabs">
      {tabs.map((tab) => {
        const { hovering } = tab;
        if (!hovering || hovering.isMinimized || hovering.isPoppedOut) return null;
        return <HoveringTab key={hovering.key} tab={tab} hovering={hovering} actions={actions} />;
      })}
    </div>
  );
}

interface HoveringTabProps {
  tab: OpenView;
  hovering: NonNullable<OpenView["hovering"]>;
  actions: TabActions;
}

/**
 * A tab on top of the page, with its buttons at the right end of its title. It moves by the title, which also takes it to
 * a list of tabs or icons, or out of the browser, and resizes by its edges and corners. Anything that is done in it brings it to the front.
 */
function HoveringTab({ tab, hovering, actions }: HoveringTabProps) {
  const { id, title, icon, isUnsaved, status, content } = tab;
  const { isMaximized, level } = hovering;
  const ref = useRef<HTMLElement>(null);
  const tabs = useTabAreas();
  const land = useLanding();
  const isBehind = tabs.active.hovering?.id !== id;

  const focus = () => focusView("hovering", id);
  const { moveRef, resizeRef } = useHoveringDrag(ref, {
    id,
    hovering,
    onChange: (box) => tabs.changeHovering(id, box),
    onLand: (landing) => land(id, landing),
    onPopOut: (at) => tabs.popOut(id, at),
  });

  const raise = () => {
    if (isBehind) tabs.select("hovering", id);
  };
  const minimize = () => {
    flushSync(() => tabs.changeHovering(id, { isMinimized: true }));
    // The button that was clicked is gone, so the focus moves to the one that undoes it.
    focusBarItem(id);
  };

  return (
    <section
      ref={ref}
      className="hovering-tab"
      aria-label={title}
      data-view-area="hovering"
      data-hovering={id}
      data-behind={isBehind || undefined}
      data-maximized={isMaximized || undefined}
      style={{ ...(isMaximized ? FILLED : toStyle(hovering)), zIndex: level }}
      onPointerDownCapture={raise}
      onFocusCapture={raise}
    >
      <div className="hovering-tab-header">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: The Tab key gets to the view too. */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: The same. */}
        <div
          ref={moveRef}
          className="hovering-tab-title"
          // Otherwise the page has the focus until the click.
          onMouseDown={(event) => event.preventDefault()}
          onClick={focus}
        >
          <span className="hovering-tab-icon">
            <ViewIcon icon={icon} size={16} />
            {isUnsaved && <span className="hovering-tab-mark" role="img" aria-label="Not saved" />}
            {status && <StatusMark className="hovering-tab-mark" status={status} />}
          </span>
          <Text size="sm" truncate>
            {title}
          </Text>
        </div>
        <ActionIcon variant="subtle" color="gray" aria-label="Pop out" onClick={() => tabs.popOut(id)}>
          <IconExternalLink size={16} />
        </ActionIcon>
        <ActionIcon
          variant="subtle"
          color="gray"
          aria-label={isMaximized ? "Restore" : "Maximize"}
          onClick={() => tabs.changeHovering(id, { isMaximized: !isMaximized })}
        >
          {isMaximized ? <IconSquares size={16} /> : <IconSquare size={16} />}
        </ActionIcon>
        <ActionIcon variant="subtle" color="gray" aria-label="Minimize" onClick={minimize}>
          <IconMinus size={16} />
        </ActionIcon>
        <CloseButton aria-label={`Close ${title}`} onClick={() => actions.close([tab])} />
      </div>

      {/* The key keeps the state of a view from carrying over when the tab gets another one. */}
      <div key={id} className="hovering-tab-body">
        <SaveBufferContext value={() => actions.save(tab)}>{content}</SaveBufferContext>
      </div>

      {!isMaximized && (
        <div ref={resizeRef} className="hovering-tab-edges">
          {EDGES.map((edge) => (
            <div key={edge} data-edge={edge} style={{ cursor: `${edge}-resize` }} />
          ))}
        </div>
      )}
    </section>
  );
}
