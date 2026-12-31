import { Typography } from "@mantine/core";
import type { editor } from "modern-monaco/editor-core";
import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";
import { focusView } from "../layout/focus.ts";
import { useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { passFocus } from "./focus.ts";
import { renderMarkdown } from "./markdown.ts";
import { readImage, type TextDocumentName } from "./open-files.ts";
import { toParent } from "./paths.ts";
import { rememberScroll } from "./scroll.ts";
import "./MarkdownPreview.css";

interface MarkdownPreviewProps {
  name: TextDocumentName;
  model: editor.ITextModel;
  title: string;
}

/** Shows what a Markdown text looks like, also while it changes in another window. */
export function MarkdownPreview({ name, model, title }: MarkdownPreviewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { name: session } = useCurrentSession();
  const tabs = useTabAreas();

  const openFile = useEffectEvent((path: string) => {
    flushSync(() => tabs.openFile(path));
    // The link that had it is gone.
    focusView("main");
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
      const content = renderMarkdown(model.getValue(), { directory, onOpen: openFile, readImage: findImage });
      ref.current?.replaceChildren(content);
    };
    render();
    const listener = model.onDidChangeContent(render);
    return () => listener.dispose();
  }, [name, session, model]);

  // After there is something to scroll.
  useEffect(() => {
    if (ref.current) return rememberScroll(ref.current, name);
  }, [name]);

  useEffect(() => {
    const element = ref.current;
    // For the keys that scroll.
    if (element) return passFocus(element, () => element.focus({ preventScroll: true }));
  }, []);

  return (
    <Typography ref={ref} className="markdown-preview" role="document" aria-label={title} tabIndex={0} />
  );
}
