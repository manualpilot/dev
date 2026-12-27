import { Text } from "@mantine/core";
import type { FileNode } from "@manualpilot/develop-server/files";
import { NameInput } from "../NameInput.tsx";
import type { ColorScheme } from "./icons.ts";
import { findIcon } from "./icons.ts";

interface FileLabelProps {
  file: FileNode;
  /** For a directory that is open. */
  isOpen: boolean;
  scheme: ColorScheme;
  /** Whether there is a field in place of its name. */
  renaming: boolean;
  /** Returns whether it worked. */
  onRename: (name: string) => Promise<boolean>;
  onStopRenaming: () => void;
}

/** The icon and the name of a file or directory. */
export function FileLabel({ file, isOpen, scheme, renaming, onRename, onStopRenaming }: FileLabelProps) {
  const { name, ignored, change } = file;
  return (
    <>
      <img
        className="worktree-icon"
        src={findIcon(file, { isOpen, scheme })}
        alt=""
        width={16}
        height={16}
        draggable={false}
        data-ignored={ignored}
      />
      {renaming ? (
        // What happens in the field is not for the tree, which has keys of its own and opens what is clicked.
        // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps events from the tree.
        <div
          className="worktree-name"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <NameInput
            label="File name"
            className="worktree-name-input"
            name={name}
            isFile={!file.path.endsWith("/")}
            onSave={onRename}
            onClose={onStopRenaming}
          />
        </div>
      ) : (
        <Text span size="sm" truncate data-ignored={ignored} data-change={change}>
          {name}
        </Text>
      )}
    </>
  );
}
