import { Text } from "@mantine/core";
import { type Icon, IconCircle, IconListTree, IconTriangle, IconWorldShare } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { FileView } from "../files/FileView.tsx";
import { toFilePath } from "../files/file-views.ts";
import { ForwardsView } from "../forwards/ForwardsView.tsx";
import { TerminalView } from "../terminal/TerminalView.tsx";
import { WorktreeView } from "../worktree/WorktreeView.tsx";

/** Something the main section or a panel can show. */
export interface View {
  id: string;
  title: string;
  content: ReactNode;
}

/** A view that is picked by an icon in a bar rather than by a tab. */
export interface IconView extends View {
  icon: Icon;
}

/** The parts of the page that have tabs. */
export type TabArea = "main" | "bottom";

/** Finds a view that can have a tab, whichever area it is in. A terminal can have another name than its number. */
export function findTabView(id: string, name?: string): View | undefined {
  const path = toFilePath(id);
  if (path !== undefined) {
    return { id, title: path.replace(/.*\//s, ""), content: <FileView path={path} /> };
  }
  const number = Number(/^terminal-([1-9]\d*)$/.exec(id)?.[1]);
  if (!number) return;
  const title = name ?? `Terminal ${number}`;
  return { id, title, content: <TerminalView id={`terminal-${number}`} title={title} /> };
}

/** Picks the terminal for a new tab, which is the first one that has no tab yet in any area. */
export function nextTerminalId(openIds: readonly string[]) {
  let number = 1;
  while (openIds.includes(`terminal-${number}`)) number++;
  return `terminal-${number}`;
}

// TODO: replace the placeholders below with the real views and icons.

/** The sides of the page that have a panel and a bar with icons for its views. */
export type Side = "left" | "right";

/**
 * The views that each side panel has at first, in the order of their icons. The first one shows by default. An
 * icon can move to the other side, so no two views have the same id.
 */
export const SIDE_VIEWS: Record<Side, readonly IconView[]> = {
  left: [
    { id: "worktree", title: "Worktree", content: <WorktreeView />, icon: IconListTree },
    { ...panelPlaceholder("Left", "2"), icon: IconCircle },
    { ...panelPlaceholder("Left", "3"), icon: IconTriangle },
  ],
  right: [
    { id: "forwards", title: "Port Forwarding", content: <ForwardsView />, icon: IconWorldShare },
    { ...panelPlaceholder("Right", "2"), icon: IconCircle },
    { ...panelPlaceholder("Right", "3"), icon: IconTriangle },
  ],
};

function panelPlaceholder(side: string, number: string): View {
  const title = `${side} view ${number}`;
  const content = (
    <Text size="sm" c="dimmed">
      Placeholder for {title.toLowerCase()}
    </Text>
  );
  return { id: `${side.toLowerCase()}-${number}`, title, content };
}
