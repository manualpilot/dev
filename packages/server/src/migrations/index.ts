import workspaces from "./0001_workspaces.sql" with { type: "text" };
import git from "./0002_git.sql" with { type: "text" };
import files from "./0003_files.sql" with { type: "text" };
import auth from "./0004_auth.sql" with { type: "text" };
import forwards from "./0005_forwards.sql" with { type: "text" };
import updates from "./0006_updates.sql" with { type: "text" };
import buffers from "./0007_buffers.sql" with { type: "text" };
import dataSources from "./0008_data_sources.sql" with { type: "text" };
import fileLanguages from "./0009_file_languages.sql" with { type: "text" };
import sandbox from "./0010_sandbox.sql" with { type: "text" };
import mariadb from "./0011_mariadb.sql" with { type: "text" };

/** Every change to the schema, in order. AGENTS.md says when to edit the last one and when to add one. */
export const MIGRATIONS: readonly string[] = [
  workspaces,
  git,
  files,
  auth,
  forwards,
  updates,
  buffers,
  dataSources,
  fileLanguages,
  sandbox,
  mariadb,
];
