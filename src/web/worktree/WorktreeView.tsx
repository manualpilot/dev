import type { FileNode } from "@develop/server/files";
import { OPEN_DIRECTORIES } from "@develop/server/open-directories";
import { Text, Tree, type TreeNodeData, useComputedColorScheme, useTree } from "@mantine/core";
import { type KeyboardEvent, useMemo } from "react";
import { toFilePath } from "../files/file-views.ts";
import { useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useSharedMap } from "../useSharedDocument.ts";
import { type ColorScheme, findIcon } from "./icons.ts";
import "./WorktreeView.css";

/** Comes after the path of a directory. No file can have this in its name. */
const UNREADABLE = "\0";

type OpenDirectories = Readonly<Record<string, boolean>>;

/**
 * The files in the worktree of the session, as they are now. Which directories are open is in the document of the
 * session. It is the same in every browser, and tells the server what to send. A click on a file opens it in the main
 * section, and the one that shows there is the selected one here.
 */
export function WorktreeView() {
  const { doc, files } = useCurrentSession();
  const openMap = doc.getMap<boolean>(OPEN_DIRECTORIES);
  const open = useSharedMap(openMap);
  const scheme = useComputedColorScheme("light", { getInitialValueInEffect: false });
  const data = useMemo(() => files?.map((node) => toTreeNode(node, open, scheme)), [files, open, scheme]);
  const { active, openFile } = useTabAreas();
  const shownPath = active.main && toFilePath(active.main.id);
  const tree = useTree({
    expandedState: open,
    // The tree also calls this for files.
    onNodeExpand: (path) => {
      if (path.endsWith("/")) openMap.set(path, true);
    },
    onNodeCollapse: (path) => openMap.delete(path),
    selectedState: shownPath === undefined ? [] : [shownPath],
    // The tree also calls this for directories, and with more than one for the arrow keys with Shift.
    onSelectedStateChange: ([path, ...others]) => {
      if (path !== undefined && others.length === 0 && isFile(path)) openFile(path);
    },
  });
  const handleKeyDown = ({ key, target }: KeyboardEvent) => {
    if (key === "Enter" && target instanceof HTMLElement) {
      target.querySelector<HTMLElement>(".worktree-label")?.click();
    }
  };

  if (files === null) {
    return (
      <Text size="sm" c="red" role="alert">
        The server could not read the worktree
      </Text>
    );
  }
  return (
    data && (
      <Tree
        aria-label="Files"
        classNames={{ node: "worktree-node", label: "worktree-label" }}
        levelOffset={16}
        data={data}
        tree={tree}
        selectOnClick
        onKeyDown={handleKeyDown}
      />
    )
  );
}

function toTreeNode(node: FileNode, open: OpenDirectories, scheme: ColorScheme): TreeNodeData {
  const { name, path, ignored, children } = node;
  const isDirectory = path.endsWith("/");
  const icon = findIcon(node, { isOpen: isDirectory && open[path] === true, scheme });
  const label = (
    <>
      <img
        className="worktree-icon"
        src={icon}
        alt=""
        width={16}
        height={16}
        draggable={false}
        data-ignored={ignored}
      />
      <Text span size="sm" truncate data-ignored={ignored}>
        {name}
      </Text>
    </>
  );
  return {
    value: path,
    label,
    hasChildren: isDirectory,
    children:
      children === null ? [unreadable(path)] : children?.map((child) => toTreeNode(child, open, scheme)),
  };
}

/** Whether a node is a file, and not a directory or what takes the place of one that the server cannot read. */
function isFile(value: string) {
  return !value.endsWith("/") && !value.endsWith(UNREADABLE);
}

/** Takes the place of what is in a directory that the server cannot read. */
function unreadable(path: string): TreeNodeData {
  const label = (
    <Text span size="sm" c="red" truncate>
      The server could not read this directory
    </Text>
  );
  return { value: path + UNREADABLE, label };
}
