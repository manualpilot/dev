import { useComputedColorScheme } from "@mantine/core";
import type { editor } from "modern-monaco/editor-core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { MONOSPACE_FONTS, useLoadedFont } from "../fonts.ts";
import { addNavigationKeys } from "../language-servers/navigation.ts";
import { usePreferences } from "../preferences/PreferencesProvider.tsx";
import { passFocus } from "./focus.ts";
import { SvgPreview } from "./ImageView.tsx";
import { MarkdownPreview } from "./MarkdownPreview.tsx";
import { loadMonaco, type Monaco, setColorScheme } from "./monaco.ts";
import { type EditorFile, type FileState, findFile, findFileByModel, type TextName } from "./open-files.ts";
import { Failure, Loading } from "./placeholders.tsx";
import "./FileView.css";

export interface TextViewProps {
  name: TextName;
  title: string;
  /** For when the user saves it, instead of having the server do that. */
  onSave?: () => void;
  /** As the editor calls it. */
  language: string;
  /** Shows what the text looks like in the place of the editor, as one of these. */
  preview?: "markdown" | "svg";
  /** For the editor, other than what all of them have. */
  options?: editor.IEditorOptions;
  /** For what else the editor can do. */
  onCreate?: (editor: editor.IStandaloneCodeEditor, monaco: Monaco) => void;
}

/**
 * The editor with a file, a buffer or a query. Everyone that has it open works on the same text. The view passes the focus
 * on to the editor, also if that is not there yet.
 */
export function TextView(props: TextViewProps) {
  const [monaco, setMonaco] = useState<Monaco | "failed">();
  // The editor measures the characters when it gets the font, so that has to be there by then.
  const { family, weight } = usePreferences().fonts.editor;
  const font = useLoadedFont(MONOSPACE_FONTS[family].name, weight);

  useEffect(() => {
    loadMonaco().then(setMonaco, () => setMonaco("failed"));
  }, []);

  return (
    <div className="file-view" tabIndex={-1} data-autofocus>
      {monaco === "failed" ? (
        <Failure>The server did not send the editor</Failure>
      ) : (
        <TextContent key={props.name} {...props} monaco={monaco} font={font} />
      )}
    </div>
  );
}

interface TextContentProps extends TextViewProps {
  /** Undefined while it loads. */
  monaco: Monaco | undefined;
  /** One that has loaded, if it has. */
  font: ReturnType<typeof useLoadedFont>;
}

function TextContent({ monaco, name, language, font, preview, ...props }: TextContentProps) {
  const [shown, setShown] = useState<{ file: EditorFile; state: FileState }>();
  const scheme = useComputedColorScheme("light", { getInitialValueInEffect: false });

  useEffect(() => {
    if (monaco) setColorScheme(monaco, scheme);
  }, [monaco, scheme]);

  // Before it shows, so that it does not have another one first.
  useEffect(() => {
    if (monaco) findFile(monaco, name).setLanguage(language);
  }, [monaco, name, language]);

  useEffect(() => {
    if (!monaco) return;
    const file = findFile(monaco, name);
    file.show((state) => setShown({ file, state }));
    return () => file.hide();
  }, [monaco, name]);

  // One for all that has to load, as it would start over with another.
  if (!monaco || !font || !shown) return <Loading />;
  const { file, state } = shown;
  if ("error" in state) return <Failure>{state.error}</Failure>;
  return (
    <>
      {state.saveError && <Failure>{state.saveError}</Failure>}
      {preview === "markdown" ? (
        <MarkdownPreview name={name} model={state.model} title={props.title} />
      ) : preview === "svg" ? (
        <SvgPreview name={name} model={state.model} title={props.title} />
      ) : (
        <Editor
          key={state.model.uri.toString()}
          {...props}
          monaco={monaco}
          file={file}
          model={state.model}
          readOnly={state.readOnly}
          font={font}
        />
      )}
    </>
  );
}

interface EditorProps extends Pick<TextViewProps, "title" | "onSave" | "options" | "onCreate"> {
  monaco: Monaco;
  file: EditorFile;
  model: Extract<FileState, { model: unknown }>["model"];
  readOnly: boolean;
  font: NonNullable<TextContentProps["font"]>;
}

function Editor({ monaco, file, model, readOnly, title, font, onSave, options, onCreate }: EditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ReturnType<Monaco["editor"]["create"]>>(null);

  const { preferences, fonts } = usePreferences();
  const fontFamily = `"${font.name}", monospace`;
  const fontWeight = font.weight;
  const fontSize = fonts.editor.size;
  const renderWhitespace = preferences?.["editor.renderWhitespace"] ?? "all";
  const wordWrap = preferences?.["editor.wordWrap"] ?? "on";
  const wordWrapColumn = preferences?.["editor.wordWrapColumn"] ?? 80;

  const save = useEffectEvent(() => (onSave ? onSave() : file.save()));
  const createEditor = useEffectEvent((container: HTMLElement) => {
    // It would ask what to do with characters that only few take for the end of a line.
    const created = monaco.editor.create(container, {
      // What shows next to the cursor can be higher than the editor.
      fixedOverflowWidgets: true,
      // The context menu would be where the colors of the theme do not get to.
      useShadowDOM: false,
      // On the scroll bar, lines that changed, matches of a search and problems are next to each other.
      overviewRulerLanes: 3,
      ...options,
      model,
      readOnly,
      ariaLabel: title,
      fontFamily,
      fontSize,
      fontWeight,
      renderWhitespace,
      wordWrap,
      wordWrapColumn,
      unusualLineTerminators: "off",
    });
    created.addAction({
      id: "save",
      label: "Save",
      // The browser would save the page.
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => save(),
    });
    addNavigationKeys(monaco, created, (model) => findFileByModel(model)?.toPlace());
    onCreate?.(created, monaco);
    return created;
  });

  useEffect(() => {
    if (!containerRef.current) return;
    const created = createEditor(containerRef.current);
    editorRef.current = created;
    const detach = file.attach(created);
    const stopFocus = passFocus(containerRef.current, () => file.focus());
    return () => {
      stopFocus();
      detach();
      created.dispose();
    };
  }, [file]);

  useEffect(() => editorRef.current?.updateOptions({ readOnly }), [readOnly]);

  useEffect(
    () => editorRef.current?.updateOptions({ fontFamily, fontSize, fontWeight }),
    [fontFamily, fontSize, fontWeight],
  );

  useEffect(() => {
    if (options) editorRef.current?.updateOptions(options);
  }, [options]);

  useEffect(
    () => editorRef.current?.updateOptions({ renderWhitespace, wordWrap, wordWrapColumn }),
    [renderWhitespace, wordWrap, wordWrapColumn],
  );

  useEffect(() => editorRef.current?.updateOptions({ ariaLabel: title }), [title]);

  return <div ref={containerRef} className="file-view-editor" />;
}
