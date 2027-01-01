import { type CSSProperties, useEffect, useState } from "react";
import { tokenizeCode } from "../files/monaco.ts";
import { MONOSPACE_FONTS, useLoadedFont } from "../fonts.ts";
import { CursorShape } from "./CursorShape.tsx";
import { type MonospaceStyle, usePreferences } from "./PreferencesProvider.tsx";
import "./previews.css";

const CODE = `// The quick brown fox jumps over the lazy dog 0123456789
fn main() {
    println!("Hello, world!");
}`;

/** A few lines of code that look as in the editor. */
export function EditorPreview() {
  const { preferences, fonts } = usePreferences();
  const style = useTextStyle(fonts.editor);
  // The code is there before its colors are.
  const [lines, setLines] = useState<Awaited<ReturnType<typeof tokenizeCode>>>(() =>
    CODE.split("\n").map((content) => [{ content, htmlStyle: {} }]),
  );

  useEffect(() => {
    // It can do without them.
    tokenizeCode(CODE, "rust").then(setLines, () => {});
  }, []);

  const whitespace = preferences?.["editor.renderWhitespace"];
  const wordWrap = preferences?.["editor.wordWrap"];
  const limit = `${preferences?.["editor.wordWrapColumn"]}ch`;
  // A single space between words is not at a boundary. None of the code is selected, or has spaces at the end.
  const isShown = (spaces: string) =>
    whitespace === "all" || (whitespace === "boundary" && spaces.length > 1);

  return (
    <pre
      className="preferences-preview"
      data-wrapping={wordWrap !== "off" || undefined}
      style={{
        ...style,
        // Without the editor width, it can be wider than the room that it has.
        width: wordWrap === "wordWrapColumn" ? "max-content" : undefined,
        maxWidth: wordWrap === "wordWrapColumn" || wordWrap === "bounded" ? limit : undefined,
      }}
    >
      {lines.map((tokens, line) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the lines and their parts stay where they are
        <div key={line}>
          {tokens.map(({ content, htmlStyle }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: as above
            <span key={index} style={htmlStyle as CSSProperties}>
              {content.split(/( +)/).map((part, index) =>
                part.startsWith(" ") && isShown(part) ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: as above
                  <span key={index} className="preferences-space">
                    {/* A line can still end here. */}
                    {`${"·".repeat(part.length)}\u200b`}
                  </span>
                ) : (
                  part
                ),
              )}
            </span>
          ))}
        </div>
      ))}
    </pre>
  );
}

/** A terminal that has the focus. */
export function TerminalPreview() {
  const { preferences, fonts } = usePreferences();
  return (
    <pre className="preferences-preview" data-wrapping style={useTextStyle(fonts.terminal)}>
      {"$ cargo run\nHello, world!\n$ "}
      <CursorShape
        shape={preferences?.["terminal.cursorStyle"]}
        isBlinking={preferences?.["terminal.cursorBlink"]}
      />
    </pre>
  );
}

/** The font before stays until the new one has loaded. */
function useTextStyle({ family, size, weight }: MonospaceStyle): CSSProperties {
  const font = useLoadedFont(MONOSPACE_FONTS[family].name, weight);
  return {
    fontFamily: font && `"${font.name}", monospace`,
    fontWeight: font?.weight,
    fontSize: size,
  };
}
