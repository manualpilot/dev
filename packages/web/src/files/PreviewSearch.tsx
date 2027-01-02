import { ActionIcon, CloseButton, Group, Text, TextInput } from "@mantine/core";
import { escapePattern } from "@manualpilot/mp-dev-server/search-pattern";
import { IconAbc, IconArrowDown, IconArrowUp, IconLetterCase, IconRegex } from "@tabler/icons-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { SearchToggle } from "../search/SearchToggle.tsx";
import { findPlaceInText, findSelection, type PageText, readText, toPageRanges } from "./page-text.ts";
import { revealRange } from "./scroll.ts";
import { findMatches, MAX_MATCHES, type TextSearch } from "./text-search.ts";
import "./PreviewSearch.css";

/** In pixels, as in the style. */
const MARK_HEIGHT = 6;

const EMPTY: TextSearch = { pattern: "", isRegex: false, isCaseSensitive: false, isWholeWord: false };

/** The keys that switch an option, as in the editor. */
const OPTION_KEYS: Record<string, "isCaseSensitive" | "isWholeWord" | "isRegex" | undefined> = {
  KeyC: "isCaseSensitive",
  KeyW: "isWholeWord",
  KeyR: "isRegex",
};

interface PreviewSearchProps {
  /** The element that scrolls, with one in it that has the content. */
  pageRef: RefObject<HTMLElement | null>;
}

/**
 * Searches the text of a preview as the editor does that, in place of the browser. The bar for it opens with the keys that
 * the browser has for that.
 */
export function PreviewSearch({ pageRef }: PreviewSearchProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState(EMPTY);
  /** What the preview says, while the bar is open. */
  const [text, setText] = useState<PageText>();
  /** Where the user is in the text. It is another one each time that they go somewhere, also to the same place. */
  const [place, setPlace] = useState({ position: 0 });
  const isOpen = text !== undefined;

  const matches = useMemo(() => (text ? findMatches(text.text, search) : []), [text, search]);
  const ranges = useMemo(() => (text && matches ? toPageRanges(text, matches) : []), [text, matches]);
  // After the last one, it starts over.
  const index = Math.max(matches?.findIndex(({ start }) => start >= place.position) ?? 0, 0);
  const current = ranges[index];

  const open = () => {
    const page = pageRef.current;
    if (!page) return;
    const text = readText(page);
    const selected = findSelection(page);
    // It stays what it is for a match, which is also selected after the bar was closed.
    const [match] = (selected && findMatches(selected.text, search)) ?? [];
    const isMatch = match?.start === 0 && match.end === selected?.text.length;
    flushSync(() => {
      if (selected && !isMatch) {
        setSearch({ ...search, pattern: search.isRegex ? escapePattern(selected.text) : selected.text });
      }
      if (selected || !isOpen) setPlace({ position: findPlaceInText(page, text, selected?.range) });
      setText(text);
    });
    inputRef.current?.select();
  };
  const close = () => {
    flushSync(() => setText(undefined));
    pageRef.current?.focus({ preventScroll: true });
    // So that the user still sees where it is.
    if (!current) return;
    const { startContainer, startOffset, endContainer, endOffset } = current;
    window.getSelection()?.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset);
  };
  const step = (by: 1 | -1) => {
    const next = matches?.at((index + by) % matches.length);
    if (next) setPlace({ position: next.start });
  };

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    const page = pageRef.current;
    if (!page || event.defaultPrevented || event.isComposing || !isForPage(event.target, page)) return;
    const key = event.key.toLowerCase();
    const isCommand = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (isCommand && !event.shiftKey && key === "f") open();
    else if (key === "f3" || (isCommand && key === "g")) {
      if (isOpen) step(event.shiftKey ? -1 : 1);
      else open();
    } else if (key === "escape" && isOpen && page.parentElement?.contains(event.target as Element)) close();
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKey(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  // The text can change in another window, and code gets its colors later.
  useEffect(() => {
    const page = pageRef.current;
    if (!page || !isOpen) return;
    const observer = new MutationObserver(() => setText(readText(page)));
    observer.observe(page, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [pageRef, isOpen]);

  useEffect(() => highlight("preview-match", ranges), [ranges]);
  useEffect(() => highlight("preview-current-match", current ? [current] : [], 1), [current]);

  const reveal = useEffectEvent(() => {
    if (pageRef.current && current) revealRange(pageRef.current, current);
  });
  // Not when only the text changes, as the user can have scrolled since then.
  // biome-ignore lint/correctness/useExhaustiveDependencies(search): The current match is another one with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies(place): The same.
  useEffect(() => reveal(), [search, place]);

  if (!isOpen) return;
  const change = (parts: Partial<TextSearch>) => setSearch({ ...search, ...parts });
  const handleKeyDown = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    // On a Mac, they type another character without the command key.
    const isOption = event.altKey && (event.metaKey || /^[a-z]$/i.test(event.key));
    const option = isOption ? OPTION_KEYS[event.code] : undefined;
    if (option) change({ [option]: !search[option] });
    else if (event.key === "Enter") step(event.shiftKey ? -1 : 1);
    else return;
    event.preventDefault();
  };
  const count = `${matches?.length}${matches?.length === MAX_MATCHES ? "+" : ""}`;
  return (
    <>
      <MatchMarks pageRef={pageRef} ranges={ranges} />
      <search className="preview-search" aria-label="Find">
        <TextInput
          ref={inputRef}
          className="preview-search-input"
          size="xs"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-label="Find"
          placeholder="Find"
          value={search.pattern}
          onChange={({ currentTarget }) => change({ pattern: currentTarget.value })}
          onKeyDown={handleKeyDown}
          error={matches === undefined}
          rightSectionWidth={76}
          rightSection={
            <Group gap={2} wrap="nowrap">
              <SearchToggle
                label="Match case"
                icon={IconLetterCase}
                isOn={search.isCaseSensitive}
                onChange={(isCaseSensitive) => change({ isCaseSensitive })}
              />
              <SearchToggle
                label="Match whole word"
                icon={IconAbc}
                isOn={search.isWholeWord}
                onChange={(isWholeWord) => change({ isWholeWord })}
              />
              <SearchToggle
                label="Regular expression"
                icon={IconRegex}
                isOn={search.isRegex}
                onChange={(isRegex) => change({ isRegex })}
              />
            </Group>
          }
        />
        <Text className="preview-search-count" size="xs" c="dimmed" truncate role="status">
          {search.pattern && (current ? `${index + 1} of ${count}` : "No results")}
        </Text>
        <ActionIcon
          size={22}
          variant="subtle"
          color="gray"
          aria-label="Previous match"
          disabled={!current}
          onClick={() => step(-1)}
        >
          <IconArrowUp size={16} />
        </ActionIcon>
        <ActionIcon
          size={22}
          variant="subtle"
          color="gray"
          aria-label="Next match"
          disabled={!current}
          onClick={() => step(1)}
        >
          <IconArrowDown size={16} />
        </ActionIcon>
        <CloseButton size={22} iconSize={16} aria-label="Close" onClick={close} />
      </search>
    </>
  );
}

interface MatchMarksProps extends PreviewSearchProps {
  ranges: readonly Range[];
}

/** Marks where the matches are in the whole preview, on top of its scroll bar. */
function MatchMarks({ pageRef, ranges }: MatchMarksProps) {
  /** How far each one is from the top, in pixels. */
  const [marks, setMarks] = useState<readonly number[]>([]);

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    // It is also called at first. Images make the content higher when they load.
    const observer = new ResizeObserver(() => setMarks(placeMarks(page, ranges)));
    for (const element of [page, ...page.children]) observer.observe(element);
    return () => observer.disconnect();
  }, [pageRef, ranges]);

  return (
    <div className="preview-search-marks" aria-hidden>
      {marks.map((top) => (
        <span key={top} style={{ top }} />
      ))}
    </div>
  );
}

function placeMarks(page: HTMLElement, ranges: readonly Range[]) {
  const { clientHeight, scrollHeight, scrollTop } = page;
  const start = page.getBoundingClientRect().top - scrollTop;
  const places = ranges.map((range) => {
    const place = ((range.getBoundingClientRect().top - start) / scrollHeight) * clientHeight;
    return Math.round(Math.min(place, clientHeight - MARK_HEIGHT));
  });
  // Many can be in the same place.
  return [...new Set(places)];
}

/** Gives ranges the style with this name. Every preview that shows can do that. Returns a function that stops it. */
function highlight(name: string, ranges: readonly Range[], priority = 0) {
  const highlight = CSS.highlights.get(name) ?? new Highlight();
  highlight.priority = priority;
  CSS.highlights.set(name, highlight);
  for (const range of ranges) highlight.add(range);
  return () => {
    for (const range of ranges) highlight.delete(range);
  };
}

/**
 * Whether a key is for a preview. In the main section, that also has the keys from the parts of the app that cannot use
 * them, such as the worktree after a click on the file there.
 */
function isForPage(target: EventTarget | null, page: Element) {
  if (!(target instanceof Element)) return false;
  const [part, otherPart] = [page, target].map((element) => element.closest<HTMLElement>("[data-view-area]"));
  const [area, other] = [part, otherPart].map((element) => element?.dataset.viewArea);
  // Each hovering tab is a part of its own.
  if (area === other) return area !== "hovering" || part === otherPart;
  if (area !== "main" || target.closest('input, textarea, [role="textbox"], [role="dialog"]')) return false;
  return !document.querySelector(`[data-view-area="${other}"] .markdown-preview`);
}
