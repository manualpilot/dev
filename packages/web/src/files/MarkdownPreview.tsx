import { Typography } from "@mantine/core";
import DOMPurify, { type Config } from "dompurify";
import { marked } from "marked";
import type { editor } from "modern-monaco/editor-core";
import { useEffect, useRef } from "react";
import { passFocus } from "./focus.ts";
import "./MarkdownPreview.css";

/** A file can have any HTML, from anyone. It must not run anything, or change what is around the preview. */
const SAFE_HTML = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ["style", "form", "button", "select", "textarea"],
  FORBID_ATTR: ["style", "class", "id", "name"],
  ALLOW_DATA_ATTR: false,
} satisfies Config;

interface MarkdownPreviewProps {
  model: editor.ITextModel;
  title: string;
}

/** Shows what a Markdown text looks like, also while it changes in another window. */
export function MarkdownPreview({ model, title }: MarkdownPreviewProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const render = () => ref.current?.replaceChildren(renderMarkdown(model.getValue()));
    render();
    const listener = model.onDidChangeContent(render);
    return () => listener.dispose();
  }, [model]);

  useEffect(() => {
    const element = ref.current;
    // For the keys that scroll.
    if (element) return passFocus(element, () => element.focus({ preventScroll: true }));
  }, []);

  return (
    <Typography ref={ref} className="markdown-preview" role="document" aria-label={title} tabIndex={0} />
  );
}

function renderMarkdown(text: string) {
  const html = marked.parse(text, { async: false });
  const content = DOMPurify.sanitize(html, { ...SAFE_HTML, RETURN_DOM_FRAGMENT: true });
  if (!content) return "";
  for (const link of content.querySelectorAll("[href]")) {
    if (/^(https?|mailto):/i.test(link.getAttribute("href") ?? "")) {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noreferrer");
    } else {
      // It would be a page of the app, and not the file next to this one.
      link.removeAttribute("href");
    }
  }
  for (const image of content.querySelectorAll("img[src]")) {
    // The same here. Without it, the text for the image shows.
    if (!/^(https?|data):/i.test(image.getAttribute("src") ?? "")) image.removeAttribute("src");
  }
  return content;
}
