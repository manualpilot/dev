import { Button, Text, useComputedColorScheme } from "@mantine/core";
import type { FoundFile, FoundLine, SearchResult } from "@manualpilot/mp-dev-server/search";
import { IconPlayerStopFilled } from "@tabler/icons-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  memo,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from "react";
import { flushSync } from "react-dom";
import { passFocus } from "../files/focus.ts";
import { loadMonaco } from "../files/monaco.ts";
import { findFile } from "../files/open-files.ts";
import { PageWithBar } from "../files/PageWithBar.tsx";
import { toName, toParent } from "../files/paths.ts";
import { Failure, Loading } from "../files/placeholders.tsx";
import { setPreview } from "../files/previews.ts";
import { focusView } from "../layout/focus.ts";
import { useLatestTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useDelay } from "../useDelay.ts";
import { type ColorScheme, findIcon } from "../worktree/icons.ts";
import { useRevealDirectory } from "../worktree/reveal.ts";
import { useOpenFile } from "../worktree/useOpenFile.ts";
import { describeResult, splitText, toEditorRange } from "./results.ts";
import { markOpened, runSearch, stopSearch, useSearch, useStartedSearch } from "./searches.ts";
import "./SearchResultsView.css";

/** In milliseconds. Most searches are done by then, and it would only flicker. */
const LOADING_DELAY = 300;

/** How far the results are scrolled, in pixels. They stay there while the tab shows something else. */
const scrollPlaces = new WeakMap<SearchResult, number>();

/** The files and directories that the last search in the session found, and the lines in them. */
export function SearchResultsView({ title }: { title: string }) {
  const { name: session, doc } = useCurrentSession();
  const started = useStartedSearch(doc);
  const { result, error, running, opened } = useSearch(session) ?? {};
  const isLoading = useDelay(running, LOADING_DELAY);

  useEffect(() => {
    if (started) runSearch(session, started);
  }, [session, started]);

  const actions = isLoading ? (
    <Button
      size="compact-xs"
      variant="default"
      leftSection={<IconPlayerStopFilled size={12} />}
      onClick={() => stopSearch(session)}
    >
      Stop
    </Button>
  ) : (
    result && (
      <Text size="xs" c="dimmed" pr={8} role="status">
        {describeResult(result)}
      </Text>
    )
  );
  return (
    <PageWithBar label={started?.pattern ?? ""} actions={actions}>
      {isLoading ? (
        <Loading label="Searching" />
      ) : error !== undefined ? (
        <Failure>{error}</Failure>
      ) : (
        result && <ResultList title={title} result={result} opened={opened} />
      )}
    </PageWithBar>
  );
}

interface ResultListProps {
  title: string;
  result: SearchResult;
  /** The key of the row with what was opened last. */
  opened: string | undefined;
}

/**
 * A click on a file or a line shows it in the editor, and one on a directory shows that in the worktree. The arrow keys go
 * from one row to the next.
 */
function ResultList({ title, result, opened }: ResultListProps) {
  const ref = useRef<HTMLElement>(null);
  const { name: session } = useCurrentSession();
  const latestTabs = useLatestTabAreas();
  const openFile = useOpenFile();
  const revealDirectory = useRevealDirectory();
  const scheme = useComputedColorScheme("light", { getInitialValueInEffect: false });

  const openLine = (path: string, line: FoundLine) => {
    const name = `${session}/${path}` as const;
    // A preview has no lines.
    setPreview(name, false);
    flushSync(() => latestTabs.current.openFile(path));
    focusView("main");
    loadMonaco().then(
      (monaco) => findFile(monaco, name).select(toEditorRange(line)),
      // This shows in place of the text.
      () => {},
    );
  };
  const handleClick = async ({ target }: MouseEvent) => {
    const row = target instanceof Element ? target.closest<HTMLElement>("[data-row]") : null;
    const key = row?.dataset.row ?? "";
    const [fileIndex, lineIndex] = key.split(":").map(Number);
    const file = result.files[fileIndex ?? -1];
    if (!row || !file) return;
    markOpened(session, key);
    const line = file.lines[lineIndex ?? -1];
    if (line) openLine(file.path, line);
    else if (file.path.endsWith("/")) revealDirectory(file.path);
    else focusView(await openFile(file.path));
  };

  const findRows = () => [...(ref.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
  const handleKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const rows = findRows();
    const index = rows.findIndex((row) => row.matches(":focus"));
    rows[Math.max(index + step, 0)]?.focus();
  };
  const focusOpened = useEffectEvent(() =>
    findRows()
      .find((row) => row.dataset.row === opened)
      ?.focus({ preventScroll: true }),
  );
  useEffect(() => {
    if (ref.current) return passFocus(ref.current, () => focusOpened());
  }, []);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.scrollTop = scrollPlaces.get(result) ?? 0;
    // The browser only tells of it with the next frame, and the list can be gone by then.
    return () => void scrollPlaces.set(result, element.scrollTop);
  }, [result]);

  return (
    <section
      ref={ref}
      className="search-results"
      aria-label={title}
      tabIndex={-1}
      data-autofocus
      onClick={handleClick}
      onKeyDown={handleKeyDown}
    >
      <ResultRows files={result.files} opened={opened} scheme={scheme} />
    </section>
  );
}

interface ResultRowsProps {
  files: readonly FoundFile[];
  opened: string | undefined;
  scheme: ColorScheme;
}

/** There can be many, so these are only the elements themselves. The key of a row has the places in the lists. */
const ResultRows = memo(function ResultRows({ files, opened, scheme }: ResultRowsProps) {
  const toRowProps = (key: string) => ({
    type: "button" as const,
    "data-row": key,
    "data-opened": key === opened || undefined,
    // Only one is a stop for the Tab key.
    tabIndex: key === (opened ?? "0") ? 0 : -1,
  });
  return files.map(({ path, name, lines }, fileIndex) => (
    <div key={path}>
      <button {...toRowProps(`${fileIndex}`)} className="search-results-file">
        <img
          src={findIcon({ name: toName(path), path }, { isOpen: false, scheme })}
          alt=""
          width={16}
          height={16}
          draggable={false}
        />
        <span>
          <MarkedText text={toName(path)} matches={name ?? []} />
        </span>
        <span className="search-results-parent">{toParent(path).replace(/\/$/, "")}</span>
      </button>
      {lines.map(({ number, text, matches }, lineIndex) => (
        <button key={number} {...toRowProps(`${fileIndex}:${lineIndex}`)} className="search-results-line">
          <span className="search-results-number">{number}</span>
          <span className="search-results-text">
            <MarkedText text={text} matches={matches} />
          </span>
        </button>
      ))}
    </div>
  ));
});

function MarkedText({ text, matches }: Pick<FoundLine, "text" | "matches">) {
  return splitText(text, matches).map(({ start, text, isMatch }) =>
    isMatch ? <mark key={start}>{text}</mark> : text,
  );
}
