import { Menu } from "@mantine/core";
import { type ReactElement, useRef } from "react";

interface DataSourceMenuProps {
  name: string;
  /** For while there is a field in place of its name. */
  disabled: boolean;
  onNewQuery: () => void;
  onRefresh: () => void;
  onRename: () => void;
  onRemove: () => void;
  /** Called when it closes with the focus still in it. */
  onReturnFocus: () => void;
  /** The element that has the menu. */
  children: ReactElement;
}

/** The context menu of a data source. */
export function DataSourceMenu(props: DataSourceMenuProps) {
  const { name, disabled, onNewQuery, onRefresh, onRename, onRemove, onReturnFocus, children } = props;
  const dropdownRef = useRef<HTMLDivElement>(null);
  return (
    <Menu
      shadow="md"
      position="bottom-start"
      offset={2}
      // Mantine does this after a while, which would take the focus from the new query or the field for a new name.
      returnFocus={false}
      onClose={() => {
        if (dropdownRef.current?.contains(document.activeElement)) onReturnFocus();
      }}
    >
      <Menu.ContextMenu disabled={disabled}>{children}</Menu.ContextMenu>
      <Menu.Dropdown ref={dropdownRef} aria-label={name}>
        <Menu.Item onClick={onNewQuery}>New Query</Menu.Item>
        <Menu.Divider />
        <Menu.Item onClick={onRefresh}>Refresh</Menu.Item>
        <Menu.Item onClick={onRename}>Rename</Menu.Item>
        <Menu.Divider />
        <Menu.Item onClick={onRemove}>Remove</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
