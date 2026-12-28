-- The Yjs documents with the texts that are not saved to a file yet. A buffer goes when its tab closes. Its name is
-- only in that tab, which is in the document of the session.
CREATE TABLE buffers (
  session_id INTEGER NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  -- Also the id of the view that has the tab. It is random, so that no other document ever has it.
  id TEXT NOT NULL,
  -- As in the documents table. Null until something changes.
  state BLOB,
  PRIMARY KEY (session_id, id)
) STRICT;
