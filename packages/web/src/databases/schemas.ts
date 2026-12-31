import type { DataSource } from "@manualpilot/mp-dev-server/data-sources";
import type { DatabaseSchema } from "@manualpilot/mp-dev-server/databases";
import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { useEffect } from "react";
import { api } from "../api.ts";
import type { SourceKey } from "./query-views.ts";
import { SharedStates, useSharedStates } from "./shared-states.ts";

interface SchemaState {
  /** The last one that the server has sent. This stays while it loads again, and if the database cannot be reached. */
  schema?: DatabaseSchema;
  /** Why there is none, or no newer one. With neither of these, it loads for the first time. */
  error?: string;
  /** The one of the data source that this is for. */
  revision: number;
}

const schemas = new SharedStates<SourceKey, SchemaState>();

export function getSchema(key: SourceKey) {
  return schemas.getAll().get(key)?.schema;
}

/** Has the server read what a session has in a database. */
export async function loadSchema(session: SessionDocumentName, { id, revision }: DataSource) {
  const key: SourceKey = `${session}:${id}`;
  const loading = { ...schemas.getAll().get(key), revision };
  schemas.set(key, loading);
  const { data, error } = await api["data-sources"]({ id }).schema.get({ query: { session } });
  // It can have started again since.
  if (schemas.getAll().get(key) !== loading) return;
  if (data) return schemas.set(key, { schema: data, revision });
  const problem =
    error?.status === 409
      ? error.value
      : { error: "The server could not read this database", isUnavailable: true };
  const { schema } = loading;
  schemas.set(key, { ...(problem.isUnavailable && schema && { schema }), error: problem.error, revision });
}

/**
 * Loads what a session has in these databases, if that is not there yet, and again after a query has changed it. Returns
 * all that there is.
 */
export function useSchemas(session: SessionDocumentName, sources: readonly DataSource[]) {
  const states = useSharedStates(schemas);
  useEffect(() => {
    for (const source of sources) {
      const known = schemas.getAll().get(`${session}:${source.id}`);
      if (known?.revision !== source.revision) loadSchema(session, source);
    }
  }, [session, sources]);
  return states;
}
