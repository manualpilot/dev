import { type DragEvent, useEffect, useRef, useState } from "react";
import { canMoveInto, toDirectory } from "../files/paths.ts";
import { type Dropped, hasFiles, takeDropped } from "./dropped.ts";

/** Tells a dragged file from anything else. An editor would insert what is dragged as text. */
const TYPE = "application/x-mp-dev-file";

interface FileDragOptions {
  /** Finds the path of what an element is about, or "" for the worktree itself. */
  findPath: (element: Element) => string;
  /** Can add what the dragged one is for others than this page. */
  onDrag: (path: string, dataTransfer: DataTransfer) => void;
  onDrop: (path: string, directory: string) => void;
  onDropFromOutside: (dropped: Dropped[], directory: string) => void;
}

/**
 * Lets the mouse drag files and directories to another directory, also from outside of the page. Returns the props for the
 * element around them, and the directory that the dragged one would go to, if there is one below the pointer. What can be
 * dragged has the attribute "draggable".
 */
export function useFileDrag({ findPath, onDrag, onDrop, onDropFromOutside }: FileDragOptions) {
  const draggedRef = useRef<string>(undefined);
  const [target, setTarget] = useState<string>();

  useEffect(() => {
    window.addEventListener("dragover", refuseFiles);
    window.addEventListener("drop", refuseFiles);
    return () => {
      window.removeEventListener("dragover", refuseFiles);
      window.removeEventListener("drop", refuseFiles);
    };
  }, []);

  /** What comes from outside has no path. */
  const findDrop = ({ target: element, dataTransfer }: DragEvent) => {
    if (!(element instanceof Element)) return;
    const directory = toDirectory(findPath(element));
    // What is dragged from here can count as a file too, as it can also go outside.
    if (!dataTransfer.types.includes(TYPE)) return hasFiles(dataTransfer) ? { directory } : undefined;
    const path = draggedRef.current;
    return path !== undefined && canMoveInto(path, directory) ? { path, directory } : undefined;
  };
  const stop = () => {
    draggedRef.current = undefined;
    setTarget(undefined);
  };

  const dragProps = {
    onDragStart: ({ target: element, dataTransfer }: DragEvent) => {
      // It can also be a text that is selected.
      if (!(element instanceof HTMLElement) || !element.draggable) return;
      draggedRef.current = findPath(element);
      dataTransfer.setData(TYPE, draggedRef.current);
      onDrag(draggedRef.current, dataTransfer);
      dataTransfer.effectAllowed = "copyMove";
    },
    onDragOver: (event: DragEvent) => {
      const drop = findDrop(event);
      setTarget(drop?.directory);
      if (!drop) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = drop.path === undefined ? "copy" : "move";
    },
    onDragLeave: ({ currentTarget, relatedTarget }: DragEvent) => {
      if (!(relatedTarget instanceof Node) || !currentTarget.contains(relatedTarget)) setTarget(undefined);
    },
    onDrop: (event: DragEvent) => {
      const drop = findDrop(event);
      stop();
      if (!drop) return;
      event.preventDefault();
      if (drop.path === undefined) onDropFromOutside(takeDropped(event.dataTransfer), drop.directory);
      else onDrop(drop.path, drop.directory);
    },
    onDragEnd: stop,
  };
  return { dragProps, target };
}

/** The browser would open a file that is dropped next to the worktree, in the place of the page. */
function refuseFiles(event: globalThis.DragEvent) {
  if (event.defaultPrevented || !event.dataTransfer || !hasFiles(event.dataTransfer)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "none";
}
