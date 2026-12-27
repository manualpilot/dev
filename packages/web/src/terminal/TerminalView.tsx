import type { TerminalId } from "@develop/server/terminals";
import { Text, useComputedColorScheme } from "@mantine/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { focusTab, focusView } from "../layout/focus.ts";
import { useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { loadRestty, OpenTerminal } from "./open-terminal.ts";
import { createTheme } from "./themes.ts";
import "./TerminalView.css";

/**
 * A terminal in the worktree of the session. The server has the shell, so it goes on while no window shows it, and all
 * windows that do show the same. The tab closes when the shell ends, and the other way around.
 */
export function TerminalView({ id, title }: { id: TerminalId; title: string }) {
  const name = `${useCurrentSession().name}/${id}` as const;
  const tabs = useTabAreas();
  const scheme = useComputedColorScheme("light", { getInitialValueInEffect: false });
  const [error, setError] = useState<string>();
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<OpenTerminal>(null);

  const closeTab = useEffectEvent((container: HTMLElement) => {
    const area = container.closest("[data-view-area]");
    const isFocused = container.contains(document.activeElement);
    flushSync(() => tabs.close(id));
    if (isFocused && !focusView(area)) focusTab(area);
  });
  const open = useEffectEvent((module: Awaited<ReturnType<typeof loadRestty>>, container: HTMLElement) => {
    return new OpenTerminal(module, container, {
      name,
      label: title,
      theme: createTheme(scheme, container),
      onEnd: () => closeTab(container),
      onError: (error) => {
        terminalRef.current?.close();
        terminalRef.current = null;
        setError(error);
      },
    });
  });

  useEffect(() => {
    let isGone = false;
    loadRestty().then(
      (module) => {
        if (!isGone && containerRef.current) terminalRef.current = open(module, containerRef.current);
      },
      () => setError("The server did not send the terminal"),
    );
    return () => {
      isGone = true;
      terminalRef.current?.close();
      terminalRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (containerRef.current) terminalRef.current?.setTheme(createTheme(scheme, containerRef.current));
  }, [scheme]);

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
    </div>
  );
}
