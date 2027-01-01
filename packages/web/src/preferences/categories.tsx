import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import type { ReactNode } from "react";
import { MONOSPACE_FONT_OPTIONS, UI_FONT_OPTIONS } from "../fonts.ts";
import { type FieldProps, SelectField, SwitchField, WordWrapColumnField } from "./fields.tsx";
import { ToolchainPathField, WorktreePathField } from "./PathField.tsx";

const WHITESPACE_OPTIONS: { value: Preferences["editor.renderWhitespace"]; label: string }[] = [
  { value: "none", label: "None" },
  { value: "boundary", label: "Boundary" },
  { value: "selection", label: "Selection" },
  { value: "trailing", label: "Trailing" },
  { value: "all", label: "All" },
];

const WORD_WRAP_OPTIONS: { value: Preferences["editor.wordWrap"]; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "on", label: "Editor Width" },
  { value: "wordWrapColumn", label: "Limit" },
  { value: "bounded", label: "Editor Width up to Limit" },
];

const CURSOR_OPTIONS: { value: Preferences["terminal.cursorStyle"]; label: string }[] = [
  { value: "block", label: "Block" },
  { value: "bar", label: "Bar" },
  { value: "underline", label: "Underline" },
];

const UNFOCUSED_CURSOR_OPTIONS: { value: Preferences["terminal.unfocusedCursorStyle"]; label: string }[] = [
  ...CURSOR_OPTIONS,
  { value: "outline", label: "Outline" },
];

interface Category {
  name: string;
  settings: {
    label: string;
    render: (props: FieldProps) => ReactNode;
    /** Whether it does something with the other preferences as they are. Without this, it always does. */
    isUsed?: (preferences: Preferences) => boolean;
  }[];
}

/** All settings, in the order that they show in. The categories are in alphabetical order. */
export const CATEGORIES: Category[] = [
  {
    name: "Editor",
    settings: [
      {
        label: "Font",
        render: (props) => (
          <SelectField {...props} preference="font.editor" options={MONOSPACE_FONT_OPTIONS} />
        ),
      },
      {
        label: "Render Whitespace",
        render: (props) => (
          <SelectField {...props} preference="editor.renderWhitespace" options={WHITESPACE_OPTIONS} />
        ),
      },
      {
        label: "Word Wrap",
        render: (props) => (
          <SelectField {...props} preference="editor.wordWrap" options={WORD_WRAP_OPTIONS} />
        ),
      },
      {
        label: "Word Wrap Limit",
        render: (props) => <WordWrapColumnField {...props} />,
        isUsed: ({ "editor.wordWrap": wordWrap }) => wordWrap === "wordWrapColumn" || wordWrap === "bounded",
      },
    ],
  },
  {
    name: "Git",
    settings: [{ label: "Default Worktree Path", render: (props) => <WorktreePathField {...props} /> }],
  },
  {
    name: "Interface",
    settings: [
      {
        label: "Font",
        render: (props) => <SelectField {...props} preference="font.ui" options={UI_FONT_OPTIONS} />,
      },
    ],
  },
  {
    name: "Rust",
    settings: [{ label: "Toolchain Path", render: (props) => <ToolchainPathField {...props} /> }],
  },
  {
    name: "Terminal",
    settings: [
      {
        label: "Font",
        render: (props) => (
          <SelectField {...props} preference="font.terminal" options={MONOSPACE_FONT_OPTIONS} />
        ),
      },
      {
        label: "Cursor Style",
        render: (props) => (
          <SelectField {...props} preference="terminal.cursorStyle" options={CURSOR_OPTIONS} />
        ),
      },
      {
        label: "Blinking Cursor",
        render: (props) => <SwitchField {...props} preference="terminal.cursorBlink" />,
      },
      {
        label: "Unfocused Cursor Style",
        render: (props) => (
          <SelectField
            {...props}
            preference="terminal.unfocusedCursorStyle"
            options={UNFOCUSED_CURSOR_OPTIONS}
          />
        ),
      },
      {
        label: "Copy on Select",
        render: (props) => <SwitchField {...props} preference="terminal.copyOnSelect" />,
      },
    ],
  },
];
