-- The databases that the sessions of a workspace can query. All of them have the same ones.
CREATE TABLE data_sources (
  -- Never used again, not even after a delete, as tabs and the names of documents refer to it.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- What kind of database it is, as in "sqlite".
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  -- What it takes to open the database, as JSON. What that has depends on the kind.
  options TEXT NOT NULL,
  UNIQUE (workspace_id, kind, options)
) STRICT;

-- The Yjs documents with the texts of the queries. As a buffer, one goes when its tab closes.
CREATE TABLE queries (
  session_id INTEGER NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  -- Also the id of the view that has the tab. A part of it is random, so that no other document ever has it.
  id TEXT NOT NULL,
  data_source_id INTEGER NOT NULL REFERENCES data_sources (id) ON DELETE CASCADE,
  -- As in the documents table. Null until something changes.
  state BLOB,
  PRIMARY KEY (session_id, id)
) STRICT;
