import { Menu } from "@mantine/core";
import { type ReactElement, useRef } from "react";
import { toName } from "../files/paths.ts";

interface FileMenuProps {
  /** What it is about: a file, a directory, or "" for the worktree itself. */
  path: string;
  canPaste: boolean;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onRename: () => void;
  onDelete: () => void;
  onChange: (opened: boolean) => void;
  /** Called when it closes with the focus still in it. */
  onReturnFocus: () => void;
  /** The element that has the menu. */
  children: ReactElement;
}

/** The context menu of the files. */
export function FileMenu(props: FileMenuProps) {
  const { path, canPaste, onCut, onCopy, onPaste, onRename, onDelete, onChange, onReturnFocus, children } =
    props;
  const dropdownRef = useRef<HTMLDivElement>(null);
  return (
    <Menu
      shadow="md"
      position="bottom-start"
      offset={2}
      // Otherwise it stays open when something else is clicked with the right button.
      clickOutsideCapture
      // Mantine does this after a while, which would take the focus from the field for a new name.
      returnFocus={false}
      onChange={onChange}
      onClose={() => {
        if (dropdownRef.current?.contains(document.activeElement)) onReturnFocus();
      }}
    >
      <Menu.ContextMenu>{children}</Menu.ContextMenu>
      <Menu.Dropdown ref={dropdownRef} aria-label={toName(path) || "Worktree"}>
        {path !== "" && (
          <>
            <Menu.Item onClick={onCut}>Cut</Menu.Item>
            <Menu.Item onClick={onCopy}>Copy</Menu.Item>
          </>
        )}
        <Menu.Item disabled={!canPaste} onClick={onPaste}>
          Paste
        </Menu.Item>
        {path !== "" && (
          <>
            <Menu.Divider />
            <Menu.Item onClick={onRename}>Rename</Menu.Item>
            <Menu.Item onClick={onDelete}>Delete</Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
