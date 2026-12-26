-- The Yjs documents with the text of the files that were open in a session. Without them, the server would make a new
-- one from the file, and a browser that still has the old one would add the whole text a second time.
CREATE TABLE files (
  session_id INTEGER NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  -- From the worktree of the session.
  path TEXT NOT NULL,
  -- Tells this document from one for the same file in another database, which a browser can still have.
  document_id TEXT NOT NULL,
  -- As in the documents table.
  state BLOB NOT NULL,
  -- The part of the document that is in the file on the disk. Null if that is all of it.
  disk_state BLOB,
  PRIMARY KEY (session_id, path)
) STRICT;
