import { Button, Splitter, Text } from "@mantine/core";
import type { QueryId } from "@manualpilot/mp-dev-server/documents";
import { IconPlayerPlayFilled, IconPlayerStopFilled } from "@tabler/icons-react";
import type { editor } from "modern-monaco/editor-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { TextView } from "../files/FileView.tsx";
import { PLAIN_TEXT } from "../files/languages.ts";
import type { Monaco } from "../files/monaco.ts";
import { splitterProps } from "../layout/splitter.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { setUpDialects } from "./language.ts";
import { QueryResults } from "./QueryResults.tsx";
import { runQuery, stopQuery, useQuery } from "./queries.ts";
import { toDataSourceId } from "./query-views.ts";
import { markRecent } from "./recent-queries.ts";
import { describeQuery } from "./results.ts";
import { useSchemas } from "./schemas.ts";
import { LINE_HEIGHT, MIN_HEIGHT, PADDING, useQueryHeight } from "./useQueryHeight.ts";
import "./QueryView.css";

const EDITOR_OPTIONS: editor.IEditorOptions = {
  minimap: { enabled: false },
  // With one line, these would only be in the way.
  renderLineHighlight: "none",
  hideCursorInOverviewRuler: true,
  overviewRulerBorder: false,
  overviewRulerLanes: 0,
  lineHeight: LINE_HEIGHT,
  padding: { top: PADDING, bottom: PADDING },
  scrollBeyondLastLine: false,
  // It goes in the space below the text, which would not fit in one line otherwise.
  scrollbar: { horizontalScrollbarSize: PADDING, ignoreHorizontalScrollbarInContentHeight: true },
  // The suggestions can be higher than the editor.
  fixedOverflowWidgets: true,
  // Those are any words in the text. The ones of the database are enough.
  suggest: { showWords: false },
};

/** In milliseconds. Most queries are done by then, and the button would only flicker. */
const STOP_DELAY = 300;

/**
 * A query for a data source, with its text above the results. Everyone works on the same text, but each window has
 * results of its own, for what was run in it. Only what is selected runs, if there is something.
 */
export function QueryView({ id, title }: { id: QueryId; title: string }) {
  const { name: session, doc, dataSources } = useCurrentSession();
  const source = dataSources?.find((source) => source.id === toDataSourceId(id));
  const name = `${session}:${id}` as const;
  const { result, running } = useQuery(name);
  const canStop = useDelay(running, STOP_DELAY);
  const { height, setHeight, reset } = useQueryHeight(doc, id);
  const editorRef = useRef<editor.IStandaloneCodeEditor>(null);

  useSchemas(
    session,
    useMemo(() => (source ? [source] : []), [source]),
  );
  useEffect(setUpDialects, []);

  const run = () => {
    const [editor, model] = [editorRef.current, editorRef.current?.getModel()];
    if (!editor || !model) return;
    const selection = editor.getSelection();
    const text = selection?.isEmpty() === false ? model.getValueInRange(selection) : model.getValue();
    if (text.trim()) runQuery(name, text);
  };
  const handleFocus = () => markRecent(name);
  const setUpEditor = (created: editor.IStandaloneCodeEditor, monaco: Monaco) => {
    editorRef.current = created;
    created.addAction({
      id: "run-query",
      label: "Run",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      contextMenuGroupId: "navigation",
      run,
    });
  };

  return (
    <Splitter
      {...splitterProps}
      orientation="vertical"
      h="100%"
      sizes={[`${height}px`, "100%"]}
      onSizeChange={([size]) => setHeight(Number.parseFloat(String(size)))}
      getHandleProps={() => ({ "aria-label": "Resize query", onDoubleClick: reset })}
      onFocusCapture={handleFocus}
      // Most of the results do not take the focus.
      onPointerDownCapture={handleFocus}
    >
      <Splitter.Pane defaultSize={`${height}px`} min={`${MIN_HEIGHT}px`}>
        <TextView
          name={name}
          title={title}
          language={source?.kind ?? PLAIN_TEXT}
          options={EDITOR_OPTIONS}
          onCreate={setUpEditor}
        />
      </Splitter.Pane>
      <Splitter.Pane className="database-results-pane" defaultSize="100%" min="80px">
        <section className="database-results" aria-label="Results">
          <div className="database-toolbar">
            <Button
              size="compact-xs"
              variant={canStop ? "default" : "filled"}
              leftSection={canStop ? <IconPlayerStopFilled size={12} /> : <IconPlayerPlayFilled size={12} />}
              onClick={() => (canStop ? stopQuery(name) : run())}
            >
              {canStop ? "Stop" : "Run"}
            </Button>
            {result && (
              <Text size="xs" c="dimmed" role="status">
                {describeQuery(result)}
              </Text>
            )}
          </div>
          {result && <QueryResults result={result} />}
        </section>
      </Splitter.Pane>
    </Splitter>
  );
}

/** Whether something has been there for this long, in milliseconds, without another taking its place. */
function useDelay(value: object | undefined, delay: number) {
  const [waited, setWaited] = useState<object>();
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(() => setWaited(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return value !== undefined && waited === value;
}
