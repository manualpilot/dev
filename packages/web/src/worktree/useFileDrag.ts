import { type DragEvent, useRef, useState } from "react";
import { canMoveInto, toDirectory } from "../files/paths.ts";

/** Tells a dragged file from anything else. An editor would insert what is dragged as text. */
const TYPE = "application/x-develop-file";

/**
 * Lets the mouse drag files and directories to another directory. Returns the props for the element around them, and the
 * directory that the dragged one would go to, if there is one below the pointer. `findPath` finds the path of what an
 * element is about, or "" for the worktree itself. What can be dragged has the attribute "draggable".
 */
export function useFileDrag(
  findPath: (element: Element) => string,
  onDrop: (path: string, directory: string) => void,
) {
  const draggedRef = useRef<string>(undefined);
  const [target, setTarget] = useState<string>();

  const findDrop = ({ target: element, dataTransfer }: DragEvent) => {
    const path = draggedRef.current;
    if (path === undefined || !dataTransfer.types.includes(TYPE) || !(element instanceof Element)) return;
    const directory = toDirectory(findPath(element));
    return canMoveInto(path, directory) ? { path, directory } : undefined;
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
      dataTransfer.effectAllowed = "move";
    },
    onDragOver: (event: DragEvent) => {
      const drop = findDrop(event);
      setTarget(drop?.directory);
      if (drop) event.preventDefault();
    },
    onDragLeave: ({ currentTarget, relatedTarget }: DragEvent) => {
      if (!(relatedTarget instanceof Node) || !currentTarget.contains(relatedTarget)) setTarget(undefined);
    },
    onDrop: (event: DragEvent) => {
      const drop = findDrop(event);
      stop();
      if (!drop) return;
      event.preventDefault();
      onDrop(drop.path, drop.directory);
    },
    onDragEnd: stop,
  };
  return { dragProps, target };
}
