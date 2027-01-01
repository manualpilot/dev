import { Text, useComputedColorScheme } from "@mantine/core";
import type { TerminalId } from "@manualpilot/mp-dev-server/terminals";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { focusView } from "../layout/focus.ts";
import { useTabAreas } from "../layout/useTabAreas.ts";
import type { Area } from "../layout/views.tsx";
import { type MonospaceStyle, usePreferences } from "../preferences/PreferencesProvider.tsx";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { FileProblemModal } from "../worktree/FileProblemModal.tsx";
import type { Cursor } from "./cursor.ts";
import { loadRestty, OpenTerminal } from "./open-terminal.ts";
import { createTheme } from "./themes.ts";
import "./TerminalView.css";

type ResttyModule = Awaited<ReturnType<typeof loadRestty>>;

/**
 * A terminal in the worktree of the session. The server has the shell, so it goes on while no window shows it, and all
 * windows that do show the same. The tab closes when the shell ends, and the other way around.
 */
export function TerminalView({ id, title }: { id: TerminalId; title: string }) {
  const name = `${useCurrentSession().name}/${id}` as const;
  const tabs = useTabAreas();
  const scheme = useComputedColorScheme("light", { getInitialValueInEffect: false });
  const { preferences, fonts } = usePreferences();
  const cursorStyle = preferences?.["terminal.cursorStyle"];
  const isBlinking = preferences?.["terminal.cursorBlink"] ?? false;
  const unfocusedCursorStyle = preferences?.["terminal.unfocusedCursorStyle"] ?? "bar";
  const copyOnSelect = preferences?.["terminal.copyOnSelect"] ?? false;
  const [error, setError] = useState<string>();
  const [pasteError, setPasteError] = useState<string>();
  const [pasteErrorOpened, setPasteErrorOpened] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<OpenTerminal>(null);

  const closeTab = useEffectEvent((container: HTMLElement) => {
    const area = container.closest<HTMLElement>("[data-view-area]")?.dataset.viewArea as Area | undefined;
    const isFocused = container.contains(document.activeElement);
    flushSync(() => tabs.close(id));
    if (isFocused && area) focusView(area);
  });
  const open = useEffectEvent((module: ResttyModule, container: HTMLElement, font: MonospaceStyle) => {
    return new OpenTerminal(module, container, {
      name,
      label: title,
      theme: createTheme(scheme, container),
      font,
      cursor: createCursor(cursorStyle, isBlinking),
      unfocusedCursorStyle,
      copyOnSelect,
      onEnd: () => closeTab(container),
      onError: (error) => {
        terminalRef.current?.close();
        terminalRef.current = null;
        setError(error);
      },
      onPasteError: (error) => {
        setPasteError(error);
        setPasteErrorOpened(true);
      },
    });
  });

  // With another font it opens again, as Restty would change the size of the terminal for a moment otherwise.
  const { family, size, weight } = fonts.terminal;
  useEffect(() => {
    let isGone = false;
    loadRestty().then(
      (module) => {
        if (isGone || !containerRef.current) return;
        terminalRef.current = open(module, containerRef.current, { family, size, weight });
      },
      () => setError("The server did not send the terminal"),
    );
    return () => {
      isGone = true;
      terminalRef.current?.close();
      terminalRef.current = null;
    };
  }, [family, size, weight]);

  useEffect(() => {
    if (containerRef.current) terminalRef.current?.setTheme(createTheme(scheme, containerRef.current));
  }, [scheme]);

  useEffect(
    () => terminalRef.current?.setCursor(createCursor(cursorStyle, isBlinking)),
    [cursorStyle, isBlinking],
  );

  useEffect(() => terminalRef.current?.setUnfocusedCursorStyle(unfocusedCursorStyle), [unfocusedCursorStyle]);

  useEffect(() => terminalRef.current?.setCopyOnSelect(copyOnSelect), [copyOnSelect]);

  useEffect(() => terminalRef.current?.setLabel(title), [title]);

  if (error !== undefined) {
    return (
      <Text size="sm" c="red" p={12} role="alert">
        {error}
      </Text>
    );
  }
  return (
    <div className="terminal-view">
      <div ref={containerRef} className="terminal-view-content" tabIndex={-1} data-autofocus />
      <FileProblemModal
        opened={pasteErrorOpened}
        failed={
          pasteError === undefined ? undefined : { title: "Could not paste the image", problem: pasteError }
        }
        onClose={() => setPasteErrorOpened(false)}
      />
    </div>
  );
}

function createCursor(style: Cursor["style"] | undefined, isBlinking: boolean): Cursor | undefined {
  return style && { style, isBlinking };
}
