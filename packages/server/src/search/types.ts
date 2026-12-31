/** What to look for in the files of a session. */
export interface Search {
  /** It is looked for in the names of files and directories, and in each line of a text. */
  pattern: string;
  isRegex: boolean;
  isCaseSensitive: boolean;
  /** The paths to leave out, with all that is in them. Each one is a glob. */
  excluded: string[];
  /** Whether to also look in what Git ignores. */
  includesIgnored: boolean;
}

/** A part of a text, from the first character up to the one before the end. */
export interface Range {
  start: number;
  end: number;
}

/** A line that has what was looked for in it. */
export interface FoundLine {
  /** Counted from 1. */
  number: number;
  /** What there is to show of the line, which can be only a part of a long one. */
  text: string;
  /** How many characters the line has before that. */
  offset: number;
  /** What was found, in the text here. An empty match is not one of them. */
  matches: readonly Range[];
}

/** A file or directory that was found by its name, or by what is in it. */
export interface FoundFile {
  /** As in FileNode. */
  path: string;
  /** What was found in its name. It is missing if it was only found by its lines. */
  name?: readonly Range[];
  lines: readonly FoundLine[];
}

export interface SearchResult {
  /** In the order that they have in the worktree. */
  files: readonly FoundFile[];
  /** Whether there is more to find than this. */
  hasMore: boolean;
}
