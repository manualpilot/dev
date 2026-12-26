CREATE TABLE workspaces (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  directory TEXT NOT NULL,
  -- In milliseconds since 1970. Adding a workspace counts as opening it.
  last_opened_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
  -- Never used again, not even after a delete, as browsers and the names of documents refer to it.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- Counts from 1 in each workspace. It stays the same when the session gets another name.
  number INTEGER NOT NULL,
  -- The number, until the user picks another name.
  name TEXT NOT NULL,
  -- The Yjs document with the session's tabs and panels, as in the table below. Null until something changes.
  state BLOB,
  UNIQUE (workspace_id, number)
) STRICT;

-- The Yjs documents that all browsers share, whatever workspace and session they have open.
CREATE TABLE documents (
  name TEXT PRIMARY KEY,
  -- One Yjs update that has the whole document.
  state BLOB NOT NULL
) STRICT;
