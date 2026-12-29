-- The languages that were picked for files, where that is not the one that goes with the name. All sessions of a
-- workspace have the same ones.
CREATE TABLE file_languages (
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- From the worktree of any session. It does not matter whether there is such a file.
  path TEXT NOT NULL,
  -- As the editor in the web app calls it.
  language TEXT NOT NULL,
  PRIMARY KEY (workspace_id, path)
) STRICT;
