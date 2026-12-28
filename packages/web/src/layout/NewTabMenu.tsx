import { Menu } from "@mantine/core";
import { type ReactElement, useRef } from "react";

interface NewTabMenuProps {
  onAddTerminal: () => void;
  /** Without this, the menu does not have it. */
  onAddBuffer?: () => void;
  onOpen: () => void;
  /** Called when it closes with the focus still in it. */
  onReturnFocus: () => void;
  /** The element that has the menu. */
  children: ReactElement;
}

/** The context menu of what comes after a row of tabs. */
export function NewTabMenu({ onAddTerminal, onAddBuffer, onOpen, onReturnFocus, children }: NewTabMenuProps) {
  const dropdownRef = useRef<HTMLDivElement>(null);
  return (
    <Menu
      shadow="md"
      position="bottom-start"
      offset={2}
      // Mantine does this after a while, which would take the focus from the new tab.
      returnFocus={false}
      onOpen={onOpen}
      onClose={() => {
        if (dropdownRef.current?.contains(document.activeElement)) onReturnFocus();
      }}
    >
      <Menu.ContextMenu>{children}</Menu.ContextMenu>
      <Menu.Dropdown ref={dropdownRef} aria-label="Tabs">
        <Menu.Item onClick={onAddTerminal}>New Terminal</Menu.Item>
        {onAddBuffer && <Menu.Item onClick={onAddBuffer}>New Buffer</Menu.Item>}
      </Menu.Dropdown>
    </Menu>
  );
}
