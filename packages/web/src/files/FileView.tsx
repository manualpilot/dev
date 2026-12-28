import { Loader, Text, useComputedColorScheme } from "@mantine/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { MONOSPACE_FONTS, useLoadedFont } from "../fonts.ts";
import { usePreferences } from "../preferences/PreferencesProvider.tsx";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { loadMonaco, type Monaco, setColorScheme } from "./monaco.ts";
import { type FileState, findFile, type OpenFile, type TextDocumentName } from "./open-files.ts";
import { toName } from "./paths.ts";
import "./FileView.css";

/** The editor with a file in the worktree of the session. */
export function FileView({ path }: { path: string }) {
  return <TextView name={`${useCurrentSession().name}/${path}`} title={toName(path)} />;
}

interface TextViewProps {
  name: TextDocumentName;
  title: string;
  /** For when the user saves it, instead of having the server do that. */
  onSave?: () => void;
}

/**
 * The editor with a file or a buffer. Everyone that has it open works on the same text. The view passes the focus on to
 * the editor, also if that is not there yet.
 */
export function TextView({ name, title, onSave }: TextViewProps) {
  const [monaco, setMonaco] = useState<Monaco | "failed">();
  // The editor measures the characters when it gets the font, so that has to be there by then.
  const font = useLoadedFont(MONOSPACE_FONTS[usePreferences().fonts.editor].name);

  useEffect(() => {
    loadMonaco().then(setMonaco, () => setMonaco("failed"));
  }, []);

  return (
    <div className="file-view" tabIndex={-1} data-autofocus>
      {monaco === "failed" ? (
        <Failure>The server did not send the editor</Failure>
      ) : (
        <TextContent key={name} monaco={monaco} name={name} title={title} font={font} onSave={onSave} />
      )}
    </div>
  );
}

interface TextContentProps extends TextViewProps {
  /** Undefined while it loads. */
  monaco: Monaco | undefined;
  /** The name of a font that has loaded, if it has. */
  font: string | undefined;
}

function TextContent({ monaco, name, title, font, onSave }: TextContentProps) {
  const [shown, setShown] = useState<{ file: OpenFile; state: FileState }>();
  const scheme = useComputedColorScheme("light", { getInitialValueInEffect: false });

  useEffect(() => {
    if (monaco) setColorScheme(monaco, scheme);
  }, [monaco, scheme]);

  useEffect(() => {
    if (!monaco) return;
    const file = findFile(monaco, name);
    file.show((state) => setShown({ file, state }));
    return () => file.hide();
  }, [monaco, name]);

  // One for all that has to load, as it would start over with another.
  if (!monaco || !font || !shown) {
    return (
      <div className="file-view-loading" role="status" aria-label="Loading file">
        <Loader />
      </div>
    );
  }
  const { file, state } = shown;
  if ("error" in state) return <Failure>{state.error}</Failure>;
  return (
    <>
      {state.saveError && <Failure>{state.saveError}</Failure>}
      <Editor
        key={state.model.uri.toString()}
        monaco={monaco}
        file={file}
        model={state.model}
        readOnly={state.readOnly}
        title={title}
        font={font}
        onSave={onSave}
      />
    </>
  );
}

interface EditorProps {
  monaco: Monaco;
  file: OpenFile;
  model: Extract<FileState, { model: unknown }>["model"];
  readOnly: boolean;
  title: string;
  font: string;
  onSave: TextViewProps["onSave"];
}

function Editor({ monaco, file, model, readOnly, title, font, onSave }: EditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ReturnType<Monaco["editor"]["create"]>>(null);

  const fontFamily = `"${font}", monospace`;

  const save = useEffectEvent(() => (onSave ? onSave() : file.save()));
  const createEditor = useEffectEvent((container: HTMLElement) => {
    // It would ask what to do with characters that only few take for the end of a line.
    const options = { model, readOnly, ariaLabel: title, fontFamily, unusualLineTerminators: "off" } as const;
    const created = monaco.editor.create(container, options);
    created.addAction({
      id: "save",
      label: "Save",
      // The browser would save the page.
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => save(),
    });
    return created;
  });

  useEffect(() => {
    if (!containerRef.current) return;
    const created = createEditor(containerRef.current);
    editorRef.current = created;
    const detach = file.attach(created);
    const view = containerRef.current.closest<HTMLElement>("[data-autofocus]");
    const passFocus = () => created.focus();
    // This is only for the focus on the view itself, and not on what is in it.
    view?.addEventListener("focus", passFocus);
    if (view && document.activeElement === view) passFocus();
    return () => {
      view?.removeEventListener("focus", passFocus);
      detach();
      created.dispose();
    };
  }, [file]);

  useEffect(() => editorRef.current?.updateOptions({ readOnly }), [readOnly]);

  useEffect(() => editorRef.current?.updateOptions({ fontFamily }), [fontFamily]);

  useEffect(() => editorRef.current?.updateOptions({ ariaLabel: title }), [title]);

  return <div ref={containerRef} className="file-view-editor" />;
}

function Failure({ children }: { children: string }) {
  return (
    <Text size="sm" c="red" p={12} role="alert">
      {children}
    </Text>
  );
}
