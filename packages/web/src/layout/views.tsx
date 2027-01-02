import {
  type Icon,
  IconDatabase,
  IconDatabaseSearch,
  IconListSearch,
  IconListTree,
  IconSearch,
  IconShieldLock,
  IconTerminal2,
  IconWorldShare,
} from "@tabler/icons-react";
import type { ReactNode } from "react";
import { AddDataSource } from "../databases/AddDataSource.tsx";
import { DataSourcesView } from "../databases/DataSourcesView.tsx";
import { QueryView } from "../databases/QueryView.tsx";
import { isQueryId } from "../databases/query-views.ts";
import { BufferView } from "../files/BufferView.tsx";
import { ExternalFilePage } from "../files/ExternalFilePage.tsx";
import { FilePage } from "../files/FilePage.tsx";
import { isBufferId, toExternalPath, toFilePath } from "../files/file-views.ts";
import { ForwardsView } from "../forwards/ForwardsView.tsx";
import { SandboxView } from "../sandbox/SandboxView.tsx";
import { SANDBOX_VIEW } from "../sandbox/status.ts";
import { SearchResultsView } from "../search/SearchResultsView.tsx";
import { SearchView } from "../search/SearchView.tsx";
import { SEARCH_RESULTS_VIEW } from "../search/searches.ts";
import { TerminalView } from "../terminal/TerminalView.tsx";
import { WORKTREE_VIEW } from "../worktree/reveal.ts";
import { UploadLoader } from "../worktree/UploadLoader.tsx";
import { WorktreeView } from "../worktree/WorktreeView.tsx";

/** Something the main section or a panel can show. */
export interface View {
  id: string;
  title: string;
  /** Stands for it wherever it has an icon. That of a file goes by its name. */
  icon: Icon | { fileName: string };
  /**
   * What a tab is for, where "External" is a file outside of the worktree. Undefined for the views that the side panels
   * have at first, which are never a tab.
   */
  kind?: "File" | "External" | "Buffer" | "Terminal" | "Query" | "Search";
  content: ReactNode;
  /** Goes next to the title in a side panel. */
  action?: ReactNode;
}

/** The parts of the page that have tabs. */
export type TabArea = "main" | "bottom";

/** The sides of the page that have a panel and a bar with icons for its views. */
export type Side = "left" | "right";

/** The parts of the page that show one of their views at a time. */
export type DockArea = TabArea | Side;

/** Where a view can be. The hovering tabs are on top of the other areas, and any number of them can show. */
export type Area = DockArea | "hovering";

export const SIDES: readonly Side[] = ["left", "right"];
export const DOCK_AREAS: readonly DockArea[] = ["main", "bottom", ...SIDES];
export const AREAS: readonly Area[] = [...DOCK_AREAS, "hovering"];

export function isSide(area: Area): area is Side {
  return area === "left" || area === "right";
}

/** Finds the view for a tab, whichever area it is in. The name is for anything but a file, and the language for a buffer. */
export function findTabView(id: string, name?: string, language?: string): View | undefined {
  const path = toFilePath(id);
  if (path !== undefined) {
    const title = path.replace(/.*\//s, "");
    return { id, title, icon: { fileName: title }, kind: "File", content: <FilePage path={path} /> };
  }
  const externalPath = toExternalPath(id);
  if (externalPath !== undefined) {
    const fileName = externalPath.replace(/.*\//s, "");
    const title = name ?? fileName;
    return {
      id,
      title,
      icon: { fileName },
      kind: "External",
      content: <ExternalFilePage path={externalPath} title={title} />,
    };
  }
  if (isBufferId(id)) {
    const title = name ?? "Buffer";
    const content = <BufferView id={id} title={title} language={language} />;
    return { id, title, icon: { fileName: title }, kind: "Buffer", content };
  }
  if (isQueryId(id)) {
    const title = name ?? "Query";
    const content = <QueryView id={id} title={title} />;
    return { id, title, icon: IconDatabaseSearch, kind: "Query", content };
  }
  if (id === SEARCH_RESULTS_VIEW) {
    const title = name ?? "Search Results";
    const content = <SearchResultsView title={title} />;
    return { id, title, icon: IconListSearch, kind: "Search", content };
  }
  const number = Number(/^terminal-([1-9]\d*)$/.exec(id)?.[1]);
  if (!number) return;
  const title = name ?? "Terminal";
  const content = <TerminalView id={`terminal-${number}`} title={title} />;
  return { id, title, icon: IconTerminal2, kind: "Terminal", content };
}

/** Picks the terminal for a new tab, which is the first one that has no tab yet in any area. */
export function nextTerminalId(openIds: readonly string[]) {
  let number = 1;
  while (openIds.includes(`terminal-${number}`)) number++;
  return `terminal-${number}`;
}

/**
 * The views that each side panel has at first, in the order of their icons. The first one shows by default. An
 * icon can move to the other side, so no two views have the same id.
 */
export const SIDE_VIEWS: Record<Side, readonly View[]> = {
  left: [
    {
      id: WORKTREE_VIEW,
      title: "Worktree",
      content: <WorktreeView />,
      action: <UploadLoader />,
      icon: IconListTree,
    },
    { id: "search", title: "Search", content: <SearchView />, icon: IconSearch },
  ],
  right: [
    {
      id: "data-sources",
      title: "Data Sources",
      content: <DataSourcesView />,
      action: <AddDataSource />,
      icon: IconDatabase,
    },
    { id: "forwards", title: "Port Forwarding", content: <ForwardsView />, icon: IconWorldShare },
    // Only a session with a sandbox shows this.
    { id: SANDBOX_VIEW, title: "Sandbox", content: <SandboxView />, icon: IconShieldLock },
  ],
};

/** Whether a view is for a tab, also while that is an icon, and not one that the side panels have at first. */
export function isTab(id: string) {
  return !SIDES.some((side) => SIDE_VIEWS[side].some((view) => view.id === id));
}

/** The areas that a view can be in. Only a tab can go to all of them. */
export function findAreas(id: string) {
  return isTab(id) ? AREAS : SIDES;
}
