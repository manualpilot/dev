import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import {
  type Icon,
  IconBrandRust,
  IconEdit,
  IconGitBranch,
  IconPalette,
  IconTerminal2,
} from "@tabler/icons-react";
import type { ComponentType, ReactNode } from "react";
import { FONT_WEIGHT_OPTIONS, MONOSPACE_FONT_OPTIONS, UI_FONT_OPTIONS } from "../fonts.ts";
import { CursorShape } from "./CursorShape.tsx";
import {
  type FieldProps,
  type KeyOf,
  NumberField,
  type Options,
  ROW,
  SegmentedField,
  SelectField,
  SwitchField,
} from "./fields.tsx";
import { ToolchainPathField, WorktreePathField } from "./PathField.tsx";
import { EditorPreview, TerminalPreview } from "./previews.tsx";

const WHITESPACE_OPTIONS: Options<"editor.renderWhitespace"> = [
  { value: "none", label: "None" },
  { value: "boundary", label: "Boundary" },
  { value: "selection", label: "Selection" },
  { value: "trailing", label: "Trailing" },
  { value: "all", label: "All" },
];

const WORD_WRAP_OPTIONS: Options<"editor.wordWrap"> = [
  { value: "off", label: "Off" },
  { value: "on", label: "Editor Width" },
  { value: "wordWrapColumn", label: "Limit" },
  { value: "bounded", label: "Editor Width up to Limit" },
];

const CURSOR_OPTIONS: Options<"terminal.cursorStyle"> = [
  { value: "block", label: "Block" },
  { value: "bar", label: "Bar" },
  { value: "underline", label: "Underline" },
];

const UNFOCUSED_CURSOR_OPTIONS: Options<"terminal.unfocusedCursorStyle"> = [
  ...CURSOR_OPTIONS,
  { value: "outline", label: "Outline" },
];

interface Setting {
  label: string;
  preference: keyof Preferences;
  render: (props: FieldProps) => ReactNode;
  /** Whether it does something with the other preferences as they are. Without this, it always does. */
  isUsed?: (preferences: Preferences) => boolean;
}

interface Category {
  name: string;
  Icon: Icon;
  /** The settings by what they are for. Each group has a card. */
  groups: { name: string; settings: Setting[] }[];
  /** Shows what the settings do. */
  Preview?: ComponentType;
}

/** All settings, in the order that they show in. The categories are in alphabetical order. */
export const CATEGORIES: Category[] = [
  {
    name: "Editor",
    Icon: IconEdit,
    Preview: EditorPreview,
    groups: [
      {
        name: "Typography",
        settings: [
          select("Font", "font.editor", MONOSPACE_FONT_OPTIONS),
          slider("Font Size", "fontSize.editor", 8, 32),
          segmented("Font Weight", "fontWeight.editor", FONT_WEIGHT_OPTIONS),
        ],
      },
      {
        name: "Display & Formatting",
        settings: [
          select("Render Whitespace", "editor.renderWhitespace", WHITESPACE_OPTIONS),
          select("Word Wrap", "editor.wordWrap", WORD_WRAP_OPTIONS),
          {
            label: "Word Wrap Limit",
            preference: "editor.wordWrapColumn",
            render: (props) => (
              <NumberField {...props} preference="editor.wordWrapColumn" min={1} max={1000} />
            ),
            isUsed: ({ "editor.wordWrap": wordWrap }) =>
              wordWrap === "wordWrapColumn" || wordWrap === "bounded",
          },
        ],
      },
    ],
  },
  {
    name: "Git",
    Icon: IconGitBranch,
    groups: [
      {
        name: "Worktrees",
        settings: [
          {
            label: "Default Worktree Path",
            preference: "git.defaultWorktreePath",
            render: (props) => <WorktreePathField {...props} classNames={ROW} />,
          },
        ],
      },
    ],
  },
  {
    name: "Interface",
    Icon: IconPalette,
    groups: [
      {
        name: "Typography",
        settings: [
          select("Font", "font.ui", UI_FONT_OPTIONS),
          slider("Font Size", "fontSize.ui", 10, 20),
          segmented("Font Weight", "fontWeight.ui", FONT_WEIGHT_OPTIONS),
        ],
      },
    ],
  },
  {
    name: "Rust",
    Icon: IconBrandRust,
    groups: [
      {
        name: "Toolchain",
        settings: [
          {
            label: "Toolchain Path",
            preference: "rust.toolchain",
            render: (props) => <ToolchainPathField {...props} classNames={ROW} />,
          },
        ],
      },
    ],
  },
  {
    name: "Terminal",
    Icon: IconTerminal2,
    Preview: TerminalPreview,
    groups: [
      {
        name: "Typography",
        settings: [
          select("Font", "font.terminal", MONOSPACE_FONT_OPTIONS),
          slider("Font Size", "fontSize.terminal", 8, 32),
          segmented("Font Weight", "fontWeight.terminal", FONT_WEIGHT_OPTIONS),
        ],
      },
      {
        name: "Cursor",
        settings: [
          select("Cursor Style", "terminal.cursorStyle", CURSOR_OPTIONS, renderCursor),
          toggle("Blinking Cursor", "terminal.cursorBlink"),
          select(
            "Unfocused Cursor Style",
            "terminal.unfocusedCursorStyle",
            UNFOCUSED_CURSOR_OPTIONS,
            renderCursor,
          ),
        ],
      },
      { name: "Selection", settings: [toggle("Copy on Select", "terminal.copyOnSelect")] },
    ],
  },
];

function select<Key extends KeyOf<string>>(
  label: string,
  preference: Key,
  options: Options<Key>,
  renderIcon?: (value: Preferences[Key]) => ReactNode,
): Setting {
  return {
    label,
    preference,
    render: (props) => (
      <SelectField {...props} preference={preference} options={options} renderIcon={renderIcon} />
    ),
  };
}

function renderCursor(shape: Preferences["terminal.unfocusedCursorStyle"]) {
  return <CursorShape shape={shape} isIcon />;
}

function segmented<Key extends KeyOf<string>>(
  label: string,
  preference: Key,
  options: Options<Key>,
): Setting {
  return {
    label,
    preference,
    render: (props) => <SegmentedField {...props} preference={preference} options={options} />,
  };
}

function slider(label: string, preference: KeyOf<number>, min: number, max: number): Setting {
  return {
    label,
    preference,
    render: (props) => <NumberField {...props} preference={preference} min={min} max={max} withSlider />,
  };
}

function toggle(label: string, preference: KeyOf<boolean>): Setting {
  return { label, preference, render: (props) => <SwitchField {...props} preference={preference} /> };
}
