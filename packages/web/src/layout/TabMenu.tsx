import { Menu } from "@mantine/core";
import { type ReactElement, useRef } from "react";

interface TabMenuProps {
  title: string;
  /** For while there is a field in place of its name. */
  disabled: boolean;
  /** Whether there are no other tabs in the row. */
  isOnly: boolean;
  onRename: () => void;
  onClose: () => void;
  onCloseAll: () => void;
  onCloseOthers: () => void;
  /** Called when it closes with the focus still in it. */
  onReturnFocus: () => void;
  /** The element that has the menu. */
  children: ReactElement;
}

/** The context menu of a tab. */
export function TabMenu(props: TabMenuProps) {
  const { title, disabled, isOnly, onRename, onClose, onCloseAll, onCloseOthers, onReturnFocus, children } =
    props;
  const dropdownRef = useRef<HTMLDivElement>(null);
  return (
    <Menu
      shadow="md"
      position="bottom-start"
      offset={2}
      // Otherwise it stays open when another tab is clicked with the right button.
      clickOutsideCapture
      // Mantine does this after a while, which would take the focus from the field for a new name.
      returnFocus={false}
      onClose={() => {
        if (dropdownRef.current?.contains(document.activeElement)) onReturnFocus();
      }}
    >
      <Menu.ContextMenu disabled={disabled}>{children}</Menu.ContextMenu>
      <Menu.Dropdown ref={dropdownRef} aria-label={`Tab ${title}`}>
        <Menu.Item onClick={onRename}>Rename</Menu.Item>
        <Menu.Divider />
        <Menu.Item onClick={onClose}>Close</Menu.Item>
        <Menu.Item onClick={onCloseAll}>Close All</Menu.Item>
        <Menu.Item disabled={isOnly} onClick={onCloseOthers}>
          Close Others
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
