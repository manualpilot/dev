import type { Range as TextRange } from "@manualpilot/mp-dev-server/search";

/** Characters that come one after the other, both in the text of a page and in one of its nodes. */
interface Piece {
  /** Where they start in the text of the page. */
  start: number;
  node: Text;
  /** Where they start in the node. */
  offset: number;
}

/** What a page says, as it shows. Each paragraph, cell or line of code is a line of its own. */
export interface PageText {
  text: string;
  /** In the order of the text. */
  pieces: readonly Piece[];
}

export function readText(page: Element): PageText {
  const parts: string[] = [];
  const pieces: Piece[] = [];
  let length = 0;
  let last = "\n";

  const add = (part: string) => {
    parts.push(part);
    length += part.length;
    last = part.at(-1) ?? last;
  };
  const endLine = () => {
    if (last !== "\n") add("\n");
  };
  const addNode = (node: Text, keepsSpaces: boolean) => {
    if (keepsSpaces) {
      pieces.push({ start: length, node, offset: 0 });
      return add(node.data);
    }
    let offset = 0;
    // Several spaces show as one, and so does the end of a line. Those are every other part here.
    for (const [index, part] of node.data
      .replace(/\s/g, " ")
      .split(/( {2,})/)
      .entries()) {
      const shown = index % 2 === 1 ? " " : part;
      // There can be one before this node already, and none show at the start of a line.
      const skipped = shown.startsWith(" ") && /\s/.test(last) ? 1 : 0;
      if (shown.length > skipped) {
        pieces.push({ start: length, node, offset: offset + skipped });
        add(shown.slice(skipped));
      }
      offset += part.length;
    }
  };
  const visit = (parent: Element, keepsSpaces: boolean) => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) addNode(node, keepsSpaces);
      if (!(node instanceof Element)) continue;
      const { display, whiteSpace } = getComputedStyle(node);
      if (display === "none") continue;
      const isInLine = display.startsWith("inline") && node.localName !== "br";
      if (!isInLine) endLine();
      visit(node, whiteSpace.startsWith("pre"));
      if (!isInLine) endLine();
    }
  };
  visit(page, false);
  return { text: parts.join(""), pieces };
}

/** Finds where parts of the text are in the page. They are in order. */
export function toPageRanges({ pieces }: PageText, parts: readonly TextRange[]) {
  let index = 0;
  const findPiece = (position: number) => {
    while ((pieces[index + 1]?.start ?? Number.POSITIVE_INFINITY) <= position) index++;
    return pieces[index];
  };
  return parts.flatMap(({ start, end }) => {
    const first = findPiece(start);
    // The one with the last character, as the next one can be in another paragraph.
    const last = findPiece(end - 1);
    if (!first || !last) return [];
    const range = new Range();
    range.setStart(first.node, first.offset + start - first.start);
    range.setEnd(last.node, last.offset + end - last.start);
    return range;
  });
}

/** Finds where the user is in the text, which is at what they selected, or else at the first of it that is in view. */
export function findPlaceInText(page: Element, { pieces }: PageText, selected: Range | undefined) {
  if (selected) {
    const { startContainer, startOffset } = selected;
    const piece = pieces.findLast(({ node, offset }) => node === startContainer && offset <= startOffset);
    if (piece) return piece.start + startOffset - piece.offset;
  }
  const { top } = page.getBoundingClientRect();
  const range = new Range();
  const piece = pieces.find(({ node }) => {
    range.selectNodeContents(node);
    return range.getBoundingClientRect().bottom > top;
  });
  return piece?.start ?? 0;
}

/** Finds what is selected in a page, if that is in one line. */
export function findSelection(page: Element) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const text = selection.toString();
  if (!text.trim() || text.includes("\n") || !page.contains(range.commonAncestorContainer)) return;
  return { text, range };
}
