import { CloseButton, Tabs } from "@mantine/core";
import type { MouseEvent } from "react";
import { toFilePath } from "../files/file-views.ts";
import { NameInput } from "../NameInput.tsx";
import { TabMenu } from "./TabMenu.tsx";
import type { TabView } from "./useTabAreas.ts";

interface ViewTabProps {
  tab: TabView;
  active: boolean;
  /** Whether there are no other tabs in the row. */
  isOnly: boolean;
  /** Whether there is a field in place of its name. */
  naming: boolean;
  onStartNaming: () => void;
  /** Returns whether it worked. */
  onSaveName: (name: string) => Promise<boolean>;
  onStopNaming: () => void;
  onClose: () => void;
  onCloseAll: () => void;
  onCloseOthers: () => void;
  /** Called when its menu closes with the focus still in it. */
  onReturnFocus: () => void;
}

/**
 * One of the tabs in a row, with a button that closes it and a context menu. The middle button of the mouse closes it
 * too.
 */
export function ViewTab(props: ViewTabProps) {
  const { tab, active, isOnly, naming, onStartNaming, onSaveName, onStopNaming } = props;
  const { onClose, onCloseAll, onCloseOthers, onReturnFocus } = props;
  const { id, title, isNew, isUnsaved } = tab;
  const isFile = toFilePath(id) !== undefined;

  const handleMouseDown = (event: MouseEvent) => {
    // The middle button would scroll the row. A click on the close button would leave the field, and save the name before
    // the click is there.
    const isField = event.target instanceof HTMLInputElement;
    if (event.button === 1 || (naming && !isField)) event.preventDefault();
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
      onReturnFocus={onReturnFocus}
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
        {naming ? (
          <div className="view-tabs-name">
            <NameInput
              label="Tab name"
              className="view-tabs-name-input"
              name={title}
              isNew={isNew}
              isFile={isFile}
              isOptional={!isFile && !isNew}
              onSave={onSaveName}
              onClose={onStopNaming}
            />
          </div>
        ) : (
          <Tabs.Tab value={id} onDoubleClick={onStartNaming}>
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
