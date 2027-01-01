import DOMPurify, { type Config } from "dompurify";
import { marked } from "marked";
import { nameHeadings } from "./anchors.ts";
import { findCodeLanguage } from "./languages.ts";
import { tokenizeCode } from "./monaco.ts";
import { followLink, toAnchor } from "./paths.ts";

/** A file can have any HTML, from anyone. It must not run anything, or change what is around the preview. */
const SAFE_HTML = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ["style", "form", "button", "select", "textarea"],
  // Those with a class, an id or a name lose it after this, as that has the language of a block of code, or is an anchor.
  FORBID_ATTR: ["style"],
  // It would leave out the anchors with the name of something that a page has, such as "links".
  SANITIZE_DOM: false,
  ALLOW_DATA_ATTR: false,
} satisfies Config;

interface MarkdownOptions {
  /** The path of the directory that links and images start from. */
  directory: string;
  /** Opens the file that a link leads to, or the one with the text if there is no path, at an anchor if it has one. */
  onOpen: (path: string | undefined, anchor: string | undefined) => void;
  /** Returns the data URI of an image in the worktree, if there is one. */
  readImage: (path: string) => Promise<string | undefined>;
}

/**
 * Makes what a Markdown text looks like, and finds the anchors in it by their names. Its images and the colors of its code
 * can come later.
 */
export function renderMarkdown(text: string, { directory, onOpen, readImage }: MarkdownOptions) {
  const html = marked.parse(text, { async: false });
  const content =
    DOMPurify.sanitize(html, { ...SAFE_HTML, RETURN_DOM_FRAGMENT: true }) ?? new DocumentFragment();
  const anchors = takeAnchors(content);

  for (const code of content.querySelectorAll("pre > code[class]")) {
    const [, name = ""] = /(?:^|\s)language-([^\s,{]+)/.exec(code.className) ?? [];
    const language = findCodeLanguage(name);
    // Without its colors, it is still there.
    if (language !== undefined) colorCode(code, language).catch(() => {});
  }
  for (const element of content.querySelectorAll("[class]")) element.removeAttribute("class");

  for (const link of content.querySelectorAll<HTMLElement>("[href]")) {
    const href = link.getAttribute("href") ?? "";
    if (/^(https?|mailto):/i.test(href)) {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noreferrer");
      continue;
    }
    const path = followLink(href, directory);
    if (path === undefined && !href.startsWith("#")) {
      // It would be a page of the app.
      link.removeAttribute("href");
      continue;
    }
    link.setAttribute("href", "#");
    link.removeAttribute("target");
    const open = (event: MouseEvent) => {
      // The right button also gets here.
      if (event.button > 1) return;
      event.preventDefault();
      onOpen(path, toAnchor(href));
    };
    link.addEventListener("click", open);
    // For the middle button, which would open the app once more.
    link.addEventListener("auxclick", open);
  }

  for (const image of content.querySelectorAll("img[src]")) inlineImage(image, "src");
  for (const image of content.querySelectorAll("[srcset]")) inlineImage(image, "srcset");
  return { content, anchors };

  /** Puts an image from the worktree in the page. Without it, the text for the image shows. */
  async function inlineImage(image: Element, attribute: "src" | "srcset") {
    const value = image.getAttribute(attribute)?.trim() ?? "";
    if (/^(https?|data):/i.test(value)) return;
    image.removeAttribute(attribute);
    // There can be more than one for other sizes, and the first one is enough.
    const link = attribute === "srcset" ? value.replace(/,?\s.*$/s, "") : value;
    const path = followLink(link, directory);
    const uri = path === undefined ? undefined : await readImage(path);
    if (uri !== undefined) image.setAttribute(attribute, uri);
  }
}

/** Finds what links can lead to, and takes the ids and names away, as the app and other previews can have the same. */
function takeAnchors(content: DocumentFragment) {
  const anchors = new Map<string, Element>();
  const add = (name: string | null | undefined, element: Element) => {
    if (name && !anchors.has(name)) anchors.set(name, element);
  };
  for (const element of content.querySelectorAll("[id]")) add(element.getAttribute("id"), element);
  for (const element of content.querySelectorAll("a[name]")) add(element.getAttribute("name"), element);
  const headings = [...content.querySelectorAll("h1, h2, h3, h4, h5, h6")];
  const names = nameHeadings(headings.map(({ textContent }) => textContent));
  for (const [index, heading] of headings.entries()) add(names[index], heading);
  for (const element of content.querySelectorAll("[id], [name]")) {
    element.removeAttribute("id");
    element.removeAttribute("name");
  }
  return anchors;
}

async function colorCode(code: Element, language: string) {
  const lines = await tokenizeCode(code.textContent, language);
  const parts = lines.flatMap((line, index) => {
    const tokens = line.map(({ content, htmlStyle }) => {
      const token = document.createElement("span");
      token.textContent = content;
      for (const [name, value] of Object.entries(htmlStyle)) token.style.setProperty(name, value);
      return token;
    });
    return index === 0 ? tokens : ["\n", ...tokens];
  });
  code.replaceChildren(...parts);
}
