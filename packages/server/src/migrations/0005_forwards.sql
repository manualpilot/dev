-- The ports of this computer that the sessions make public.
CREATE TABLE forwards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  -- The one that something in the session listens on.
  local_port INTEGER NOT NULL UNIQUE,
  -- The one that the server listens on for it. No port is in both columns.
  public_port INTEGER NOT NULL UNIQUE,
  -- While this is 0, the server does not listen, but no other session can have the ports.
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
) STRICT;

CREATE INDEX forwards_by_session ON forwards (session_id);
