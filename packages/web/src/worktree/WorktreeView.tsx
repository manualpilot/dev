import {
  type RenderTreeNodePayload,
  Text,
  Tree,
  type TreeNodeData,
  useComputedColorScheme,
  useTree,
} from "@mantine/core";
import type { FileNode } from "@manualpilot/mp-dev-server/files";
import { OPEN_DIRECTORIES } from "@manualpilot/mp-dev-server/open-directories";
import { type KeyboardEvent, type SyntheticEvent, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toDataSourceId } from "../databases/query-views.ts";
import { toFilePath } from "../files/file-views.ts";
import { isInPlace, movePath, putInto, toName, toParent } from "../files/paths.ts";
import { useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useSharedMap } from "../useSharedDocument.ts";
import { DeleteFileModal } from "./DeleteFileModal.tsx";
import { FileLabel } from "./FileLabel.tsx";
import { FileMenu } from "./FileMenu.tsx";
import { type FileProblem, FileProblemModal } from "./FileProblemModal.tsx";
import { useRevealed } from "./reveal.ts";
import { forgetProblem, useUploads } from "./uploads.ts";
import { useFileActions } from "./useFileActions.ts";
import { useFileDrag } from "./useFileDrag.ts";
import "./WorktreeView.css";

/** Comes after the path of a directory. No file can have this in its name. */
const UNREADABLE = "\0";

/**
 * The files in the worktree of the session, as they are now. Which directories are open is in the document of the
 * session. It is the same in every browser, and tells the server what to send. A click on a file opens it in the main
 * section, or a query if it is a database, and the one that shows there is the selected one here. Files and directories
 * can be dragged to another directory, or out of the browser to download them, and have a context menu. Those from outside
 * of the page are uploaded when they are dropped here. What is dropped or pasted next to the files goes to the top of the
 * worktree.
 */
export function WorktreeView() {
  const { name: session, doc, dataSources } = useCurrentSession();
  const openMap = doc.getMap<boolean>(OPEN_DIRECTORIES);
  const open = useSharedMap(openMap);
  const scheme = useComputedColorScheme("light", { getInitialValueInEffect: false });
  const { files, clipboard, ...actions } = useFileActions();
  const data = useMemo(() => files?.map(toTreeNode), [files]);
  const { active } = useTabAreas();
  const shownId = active.main?.id ?? "";
  const shownSource = dataSources?.find(({ id }) => id === toDataSourceId(shownId));
  const shownPath = toFilePath(shownId) ?? shownSource?.location;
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
      if (path !== undefined && others.length === 0 && isFile(path)) actions.open(path);
    },
  });
  const handleKeyDown = ({ key, target }: KeyboardEvent) => {
    if (key === "Enter" && target instanceof HTMLElement) {
      target.querySelector<HTMLElement>(".worktree-label")?.click();
    }
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const findRows = () => [
    ...(containerRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []),
  ];
  /** Moves the focus to the first of these that shows. */
  const focusRow = (...paths: (string | undefined)[]) => {
    const rows = findRows();
    const found = paths.flatMap((path) => rows.find((row) => row.dataset.value === path) ?? []);
    found[0]?.focus();
    return found.length > 0;
  };
  useRevealed((path) => {
    const row = findRows().find((row) => row.dataset.value === path);
    // Only what the main section shows is selected, so the outline tells where another one is, also after a click.
    row?.focus({ focusVisible: true });
    return row !== undefined;
  });

  // What these are about stays the same while they fade out.
  const [menuPath, setMenuPath] = useState("");
  const [menuOpened, setMenuOpened] = useState(false);
  const [deletedPath, setDeletedPath] = useState("");
  const [deleteOpened, setDeleteOpened] = useState(false);
  const [failed, setFailed] = useState<FileProblem>();
  const [problemOpened, setProblemOpened] = useState(false);
  const [renamedPath, setRenamedPath] = useState<string>();

  const pickMenu = ({ target }: SyntheticEvent) => {
    if (target instanceof Element) setMenuPath(findPath(target));
  };

  const showProblem = (title: string, problem: string | undefined) => {
    if (problem === undefined) return;
    setFailed({ title, problem });
    setProblemOpened(true);
  };

  // An upload can also have failed while the panel did not show the files.
  const { problem: uploadProblem } = useUploads(session);
  useEffect(() => {
    if (!uploadProblem) return;
    setFailed(uploadProblem);
    setProblemOpened(true);
    forgetProblem(session);
  }, [uploadProblem, session]);

  const moveInto = async (path: string, directory: string) => {
    const problem = await actions.moveInto(path, directory);
    showProblem(`Could not move ${toName(path)}`, problem);
    // It is a new element, without the focus that the old one had. It does not show yet in a directory that was closed.
    if (problem === undefined && document.activeElement === document.body) {
      focusRow(putInto(path, directory), directory);
    }
  };
  const { dragProps, target: dropTarget } = useFileDrag({
    findPath,
    onDrag: actions.offerDownload,
    onDrop: moveInto,
    onDropFromOutside: actions.uploadInto,
  });

  const download = async (path: string) =>
    showProblem(`Could not download ${toName(path)}`, await actions.download(path));

  const paste = async () => {
    if (!clipboard) return;
    const title = `Could not ${clipboard.isCut ? "move" : "copy"} ${toName(clipboard.path)}`;
    showProblem(title, await actions.paste(menuPath));
  };

  const rename = async (path: string, name: string) => {
    if (name.includes("/")) return false;
    const newPath = toParent(path) + name + (path.endsWith("/") ? "/" : "");
    const problem = await actions.move(path, newPath);
    if (problem !== undefined) return false;
    // The menu can be open already, when that is what the field was left for.
    setMenuPath((before) => movePath(before, path, newPath));
    // The row is another one now, and the field went with the old one.
    if (document.activeElement === document.body) focusRow(newPath);
    return true;
  };
  const stopRenaming = (path: string) => {
    // It can also stop because of a click somewhere else, which is where the focus stays then.
    const isFocused = document.activeElement?.closest(".worktree-name") != null;
    flushSync(() => setRenamedPath((before) => (before === path ? undefined : before)));
    if (isFocused) focusRow(path);
  };

  const remove = async () => {
    const rows = findRows().map((row) => row.dataset.value ?? "");
    const index = rows.indexOf(deletedPath);
    const stays = (path: string) => !isInPlace(path, deletedPath);
    const neighbor = rows.slice(index).find(stays) ?? rows.slice(0, Math.max(index, 0)).findLast(stays);
    const problem = await actions.remove(deletedPath);
    if (problem !== undefined) return problem;
    flushSync(() => setDeleteOpened(false));
    // What had the focus is gone, the modal or the row, unless the user went on with something else.
    const { activeElement } = document;
    if (activeElement === document.body || activeElement?.closest('[role="dialog"]')) focusRow(neighbor);
  };

  const renderNode = ({ node: { value: path, label, nodeProps }, elementProps }: RenderTreeNodePayload) => {
    const file: FileNode | undefined = nodeProps?.file;
    if (!file) return <div {...elementProps}>{label}</div>;
    const renaming = path === renamedPath;
    return (
      <div
        {...elementProps}
        draggable={!renaming}
        data-cut={(clipboard?.isCut && isInPlace(path, clipboard.path)) || undefined}
        data-drop={path === dropTarget || undefined}
        data-menu={(menuOpened && path === menuPath) || undefined}
      >
        <FileLabel
          file={file}
          isOpen={open[path] === true}
          scheme={scheme}
          renaming={renaming}
          onRename={(name) => rename(path, name)}
          onStopRenaming={() => stopRenaming(path)}
        />
      </div>
    );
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
      <>
        <FileMenu
          path={menuPath}
          canPaste={actions.canPaste(menuPath)}
          onCut={() => actions.cut(menuPath)}
          onCopy={() => actions.copy(menuPath)}
          onPaste={paste}
          onUpload={(isForDirectory) => actions.pickUpload(menuPath, isForDirectory)}
          onDownload={() => download(menuPath)}
          onRename={() => setRenamedPath(menuPath)}
          onDelete={() => {
            setDeletedPath(menuPath);
            setDeleteOpened(true);
          }}
          onChange={setMenuOpened}
          onReturnFocus={() => focusRow(menuPath)}
        >
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the menu can do the same as dragging. */}
          <div
            ref={containerRef}
            className="worktree"
            data-drop={dropTarget === "" || undefined}
            // The second one is for where a long touch opens the menu.
            onContextMenu={pickMenu}
            onTouchStart={pickMenu}
            {...dragProps}
          >
            <Tree
              aria-label="Files"
              classNames={{ node: "worktree-node", label: "worktree-label" }}
              levelOffset={16}
              data={data}
              tree={tree}
              renderNode={renderNode}
              selectOnClick
              onKeyDown={handleKeyDown}
            />
          </div>
        </FileMenu>
        <DeleteFileModal
          opened={deleteOpened}
          path={deletedPath}
          onCancel={() => setDeleteOpened(false)}
          onConfirm={remove}
        />
        <FileProblemModal opened={problemOpened} failed={failed} onClose={() => setProblemOpened(false)} />
      </>
    )
  );
}

function toTreeNode(file: FileNode): TreeNodeData {
  const { name, path, children } = file;
  return {
    value: path,
    label: name,
    nodeProps: { file },
    hasChildren: path.endsWith("/"),
    children: children === null ? [unreadable(path)] : children?.map(toTreeNode),
  };
}

/** Finds the path of the file or directory that an element is about, or "" for the worktree itself. */
function findPath(element: Element) {
  const { value = "" } = element.closest<HTMLElement>('[role="treeitem"]')?.dataset ?? {};
  // What takes the place of the files in a directory counts as that.
  return value.replace(UNREADABLE, "");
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
