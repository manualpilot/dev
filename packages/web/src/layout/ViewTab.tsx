import { CloseButton, Tabs } from "@mantine/core";
import type { MouseEvent } from "react";
import { toFilePath } from "../files/file-views.ts";
import { NameInput } from "../NameInput.tsx";
import type { TabView } from "./useTabAreas.ts";

interface ViewTabProps {
  tab: TabView;
  active: boolean;
  /** Whether there is a field in place of its name. */
  naming: boolean;
  onStartNaming: () => void;
  /** Returns whether it worked. */
  onSaveName: (name: string) => Promise<boolean>;
  onStopNaming: () => void;
  onClose: () => void;
}

/** One of the tabs in a row, with a button that closes it. The middle button of the mouse does that too. */
export function ViewTab(props: ViewTabProps) {
  const { tab, active, naming, onStartNaming, onSaveName, onStopNaming, onClose } = props;
  const { id, title, isNew, isUnsaved } = tab;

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
    // The close button is next to the tab, as a button cannot be inside another one.
    // biome-ignore lint/a11y/noStaticElementInteractions: The close button does the same.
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
            isFile={toFilePath(id) !== undefined}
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
  );
}
