-- What the user can set in the preferences.
CREATE TABLE preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- SQLite cannot add a column without a default, or drop one that is in a constraint, so this replaces the table.
CREATE TABLE new_sessions (
  -- Never used again, not even after a delete, as browsers and the names of documents refer to it.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- The branch that the session was added for, until the user picks another name.
  name TEXT NOT NULL,
  -- An absolute path. Sessions can share one.
  worktree TEXT NOT NULL,
  -- The Yjs document with the session's tabs and panels, as in the documents table. Null until something changes.
  state BLOB
) STRICT;

-- The sessions from before they had worktrees were all for the directory of the workspace.
INSERT INTO new_sessions (id, workspace_id, name, worktree, state)
SELECT sessions.id, workspace_id, sessions.name, directory, state
FROM sessions JOIN workspaces ON workspaces.id = workspace_id;

-- The ids go on after the last one that was ever used, which may be of a session that is gone.
DELETE FROM sqlite_sequence WHERE name = 'new_sessions';
INSERT INTO sqlite_sequence (name, seq) SELECT 'new_sessions', seq FROM sqlite_sequence WHERE name = 'sessions';

DROP TABLE sessions;
ALTER TABLE new_sessions RENAME TO sessions;

CREATE INDEX sessions_by_workspace ON sessions (workspace_id);
