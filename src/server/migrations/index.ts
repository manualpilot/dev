import workspaces from "./0001_workspaces.sql" with { type: "text" };

/** Every change to the schema, in order. AGENTS.md says when to edit the last one and when to add one. */
export const MIGRATIONS: readonly string[] = [workspaces];
