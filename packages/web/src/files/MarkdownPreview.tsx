import { Typography } from "@mantine/core";
import type { editor } from "modern-monaco/editor-core";
import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";
import { focusView } from "../layout/focus.ts";
import { useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { toLines } from "./anchors.ts";
import { passFocus } from "./focus.ts";
import { isImage } from "./images.ts";
import { renderMarkdown } from "./markdown.ts";
import { loadMonaco } from "./monaco.ts";
import { findFile, readImage, type TextName } from "./open-files.ts";
import { PreviewSearch } from "./PreviewSearch.tsx";
import { toParent } from "./paths.ts";
import { setPreview } from "./previews.ts";
import { goToAnchor, rememberScroll } from "./scroll.ts";
import "./MarkdownPreview.css";

interface MarkdownPreviewProps {
  name: TextName;
  model: editor.ITextModel;
  title: string;
}

/** Shows what a Markdown text looks like, also while it changes in another window. */
export function MarkdownPreview({ name, model, title }: MarkdownPreviewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const anchorsRef = useRef<ReadonlyMap<string, Element>>(new Map());
  const { name: session } = useCurrentSession();
  const tabs = useTabAreas();

  const openLink = useEffectEvent((path: string | undefined, anchor: string | undefined) => {
    const target = path === undefined ? name : (`${session}/${path}` as const);
    if (path === undefined || target === name) return goToAnchor(name, anchor ?? "");
    // One that has no preview shows its text.
    setPreview(target, true);
    if (anchor !== undefined) goToAnchor(target, anchor);
    const lines = toLines(anchor ?? "");
    if (lines && !isImage(path)) selectLines(target, lines);
    const area = flushSync(() => tabs.openFile(path));
    // The link that had it is gone.
    focusView(area);
  });

  useEffect(() => {
    // A buffer is not in a directory, and starts from the worktree.
    const directory = name.startsWith(`${session}/`) ? toParent(name.slice(session.length + 1)) : "";
    /** By path, so that they do not load again with each change of the text. */
    const images = new Map<string, ReturnType<typeof readImage>>();
    const findImage = (path: string) => {
      const image = images.get(path) ?? readImage(`${session}/${path}`);
      images.set(path, image);
      return image;
    };
    const render = () => {
      const options = { directory, onOpen: openLink, readImage: findImage };
      const { content, anchors } = renderMarkdown(model.getValue(), options);
      anchorsRef.current = anchors;
      contentRef.current?.replaceChildren(content);
    };
    render();
    const listener = model.onDidChangeContent(render);
    return () => listener.dispose();
  }, [name, session, model]);

  // After there is something to scroll.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return rememberScroll(element, name, (anchor) => {
      const found = anchorsRef.current.get(anchor) ?? anchorsRef.current.get(anchor.toLowerCase());
      // As in any page, these lead to the start without an anchor of that name.
      return found ?? (anchor === "" || anchor === "top" ? element : undefined);
    });
  }, [name]);

  useEffect(() => {
    const element = ref.current;
    // For the keys that scroll.
    if (element) return passFocus(element, () => element.focus({ preventScroll: true }));
  }, []);

  return (
    <div className="markdown-preview-frame">
      <PreviewSearch pageRef={ref} />
      <Typography ref={ref} className="markdown-preview" role="document" aria-label={title} tabIndex={0}>
        <div ref={contentRef} />
      </Typography>
    </div>
  );
}

/** Selects whole lines in the editor with a file, once that shows. */
function selectLines(name: TextName, { start, end }: { start: number; end: number }) {
  const range = {
    startLineNumber: start,
    startColumn: 1,
    endLineNumber: end,
    endColumn: Number.MAX_SAFE_INTEGER,
  };
  loadMonaco().then(
    (monaco) => findFile(monaco, name).select(range),
    // This shows in place of the text.
    () => {},
  );
}
