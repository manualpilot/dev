import type { DataSource } from "@manualpilot/mp-dev-server/data-sources";
import type { DatabaseKind } from "@manualpilot/mp-dev-server/databases";
import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { api } from "../api.ts";

/** Whether a file can have an SQLite database, by its name. */
export function mayBeSqlite(path: string) {
  return /\.(db|db3|s3db|sl3|sqlite|sqlite3)$/i.test(path);
}

/**
 * Adds the SQLite database in a file to the data sources of the workspace that a session is in, or finds the one that is
 * there already. The path starts from the worktree if it is not a full one, and then every session has its own. Returns
 * what went wrong otherwise.
 */
export function addSqlite(session: SessionDocumentName, path: string) {
  return add({ session, kind: "sqlite", path });
}

/** Does the same for a database on a server, by its URL. */
export function addServer(session: SessionDocumentName, kind: Exclude<DatabaseKind, "sqlite">, url: string) {
  return add({ session, kind, url });
}

type NewDataSource = Parameters<(typeof api)["data-sources"]["post"]>[0];

async function add(source: NewDataSource): Promise<DataSource | string> {
  const { data, error } = await api["data-sources"].post(source);
  if (data) return data;
  return error.status === 409 ? error.value.error : "The server could not add this database";
}

/** Returns whether it worked. */
export async function renameDataSource(id: number, name: string) {
  const { error } = await api["data-sources"]({ id }).patch({ name });
  return !error;
}

/** Leaves the database itself alone. Returns whether it worked. */
export async function removeDataSource(id: number) {
  const { error } = await api["data-sources"]({ id }).delete();
  return !error;
}
