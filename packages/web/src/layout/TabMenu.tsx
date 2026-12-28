import { Menu } from "@mantine/core";
import { type ReactElement, useRef } from "react";

interface TabMenuProps {
  title: string;
  /** For while there is a field in place of its name. */
  disabled: boolean;
  /** Whether there are no other tabs in the row. */
  isOnly?: boolean;
  onRename: () => void;
  onClose: () => void;
  /** Without these two, the menu does not have them. */
  onCloseAll?: () => void;
  onCloseOthers?: () => void;
  /** Called when it closes with the focus still in it. */
  onReturnFocus: () => void;
  onChange?: (opened: boolean) => void;
  /** The element that has the menu. */
  children: ReactElement;
}

/** The context menu of a tab, also of one that is an icon in the bar of a side panel. */
export function TabMenu(props: TabMenuProps) {
  const { title, disabled, isOnly, onRename, onClose, onCloseAll, onCloseOthers } = props;
  const { onReturnFocus, onChange, children } = props;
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
      onChange={onChange}
      onClose={() => {
        if (dropdownRef.current?.contains(document.activeElement)) onReturnFocus();
      }}
    >
      <Menu.ContextMenu disabled={disabled}>{children}</Menu.ContextMenu>
      <Menu.Dropdown ref={dropdownRef} aria-label={`Tab ${title}`}>
        <Menu.Item onClick={onRename}>Rename</Menu.Item>
        {onCloseAll && <Menu.Divider />}
        <Menu.Item onClick={onClose}>Close</Menu.Item>
        {onCloseAll && <Menu.Item onClick={onCloseAll}>Close All</Menu.Item>}
        {onCloseOthers && (
          <Menu.Item disabled={isOnly} onClick={onCloseOthers}>
            Close Others
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
