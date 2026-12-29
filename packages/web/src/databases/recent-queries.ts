import { readSessionStorageValue } from "@mantine/hooks";
import type { QueryDocumentName, QueryId, SessionDocumentName } from "@manualpilot/mp-dev-server/documents";

const KEY = "mp-dev:recent-queries";

/** The queries that had the focus in this window, also before a reload. The last one is the first here. */
let recent = readSessionStorageValue<readonly QueryDocumentName[]>({ key: KEY, defaultValue: [] });

function setRecent(names: readonly QueryDocumentName[]) {
  recent = names;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(names));
  } catch {
    // Without it, they are only forgotten with a reload.
  }
}

export function markRecent(name: QueryDocumentName) {
  if (recent[0] !== name) setRecent([name, ...recent.filter((other) => other !== name)]);
}

/** Finds the tab of the query that had the focus last, or the first one if none of them did. */
export function pickRecent<Tab extends { id: QueryId }>(session: SessionDocumentName, tabs: readonly Tab[]) {
  const names = tabs.map(({ id }): QueryDocumentName => `${session}:${id}`);
  const last = recent.find((name) => names.includes(name));
  return tabs[last === undefined ? 0 : names.indexOf(last)];
}

/** Forgets the queries of a session other than these, as their tabs are closed. */
export function keepRecent(session: SessionDocumentName, names: readonly string[]) {
  const kept = recent.filter((name) => !name.startsWith(`${session}:`) || names.includes(name));
  if (kept.length < recent.length) setRecent(kept);
}
