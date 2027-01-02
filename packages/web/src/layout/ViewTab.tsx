import { CloseButton, Tabs } from "@mantine/core";
import type { MouseEvent } from "react";
import { StatusMark } from "../terminal/StatusMark.tsx";
import { TabMenu } from "./TabMenu.tsx";
import { TabNameInput } from "./TabNameInput.tsx";
import type { OpenView } from "./useTabAreas.ts";
import { ViewIcon } from "./ViewIcon.tsx";

interface ViewTabProps {
  tab: OpenView;
  active: boolean;
  /** Whether there are no other tabs in the row. */
  isOnly: boolean;
  /** Whether there is a field in place of its name. */
  naming: boolean;
  /** Called when the focus should go to what the tabs show, after a click or when the menu closes with the focus in it. */
  onFocusView: () => void;
  onStartNaming: () => void;
  /** Returns whether it worked. */
  onSaveName: (name: string) => Promise<boolean>;
  onStopNaming: () => void;
  onClose: () => void;
  onCloseAll: () => void;
  onCloseOthers: () => void;
}

/**
 * One of the tabs in a row, with a button that closes it and a context menu. The middle button of the mouse closes it
 * too. A click passes the focus on to the view, so only the Tab key and the arrow keys give it to the tab itself.
 */
export function ViewTab(props: ViewTabProps) {
  const { tab, active, isOnly, naming, onFocusView, onStartNaming, onSaveName, onStopNaming } = props;
  const { onClose, onCloseAll, onCloseOthers } = props;
  const { id, title, icon, isUnsaved, status } = tab;
  const fileIcon = "fileName" in icon && <ViewIcon icon={icon} size={16} />;

  const handleMouseDown = (event: MouseEvent) => {
    // The middle button would scroll the row. A click on the close button would leave the field, and save the name before
    // the click is there.
    const isField = event.target instanceof HTMLInputElement;
    if (event.button === 1 || (naming && !isField)) event.preventDefault();
  };
  const handleClick = (event: MouseEvent) => {
    // The arrow keys also click on the tab that they go to, and go on from there.
    if (event.isTrusted) onFocusView();
  };
  // On some systems the middle button also pastes, into whatever has the focus.
  const handleMouseUp = (event: MouseEvent) => {
    if (event.button === 1) event.preventDefault();
  };
  const handleAuxClick = (event: MouseEvent) => {
    if (event.button !== 1) return;
    event.preventDefault();
    onClose();
  };

  return (
    <TabMenu
      title={title}
      disabled={naming}
      isOnly={isOnly}
      onRename={onStartNaming}
      onClose={onClose}
      onCloseAll={onCloseAll}
      onCloseOthers={onCloseOthers}
      onReturnFocus={onFocusView}
    >
      {/* The close button is next to the tab, as a button cannot be inside another one. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: The close button does the same. */}
      <div
        className="view-tabs-tab"
        data-view={id}
        data-active={active || undefined}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onAuxClick={handleAuxClick}
      >
        {isUnsaved && <span className="view-tabs-unsaved" role="img" aria-label="Not saved" />}
        {status && <StatusMark className="view-tabs-status" status={status} />}
        {naming ? (
          <div className="view-tabs-name" data-view-name={id}>
            {fileIcon}
            <TabNameInput tab={tab} onSave={onSaveName} onClose={onStopNaming} />
          </div>
        ) : (
          <Tabs.Tab
            value={id}
            leftSection={fileIcon}
            // Otherwise the tab has the focus until the click.
            onMouseDown={(event) => event.preventDefault()}
            onClick={handleClick}
            onDoubleClick={onStartNaming}
          >
            {title}
          </Tabs.Tab>
        )}
        <CloseButton
          className="view-tabs-close"
          size={18}
          iconSize={14}
          aria-label={`Close ${title}`}
          // Like the tabs themselves, only the active one is a stop for the Tab key.
          tabIndex={active ? 0 : -1}
          onClick={onClose}
        />
      </div>
    </TabMenu>
  );
}
