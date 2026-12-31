-- The worktrees of sessions do not work in a sandbox, which every workspace has from now on. So all sessions go, and a
-- workspace starts with a new one. Nothing cascades here, as foreign keys are off. The worktrees themselves stay.
DELETE FROM files;
DELETE FROM buffers;
DELETE FROM queries;
DELETE FROM sessions;

-- Whether the sessions run in sandboxes, and have clones instead of worktrees.
ALTER TABLE workspaces ADD COLUMN sandbox INTEGER NOT NULL DEFAULT 1 CHECK (sandbox IN (0, 1));
-- The name of the home directory that the sandboxes share. It is random, so that no other workspace ever has it. Null
-- until the first sandbox starts.
ALTER TABLE workspaces ADD COLUMN sandbox_home TEXT;
-- The paths that the user lets the sandboxes read, as a JSON array. Null until the user changes them.
ALTER TABLE workspaces ADD COLUMN sandbox_paths TEXT;
-- What the user has approved of the things that sandbox.json asks for, as JSON. Null if that is nothing.
ALTER TABLE workspaces ADD COLUMN sandbox_approved TEXT;

-- The clones that were made for sandboxed sessions. They stay after the session, and even after the workspace, as Git is
-- never safe to run in one outside of a sandbox.
CREATE TABLE clones (
  -- An absolute path.
  directory TEXT PRIMARY KEY,
  workspace_id INTEGER REFERENCES workspaces (id) ON DELETE SET NULL,
  -- The one that it was made for. Another one can be checked out by now.
  branch TEXT NOT NULL,
  -- Whether the setup command of the project has run in it.
  is_set_up INTEGER NOT NULL DEFAULT 0 CHECK (is_set_up IN (0, 1))
) STRICT;

CREATE INDEX clones_by_workspace ON clones (workspace_id);

-- The environment variables that the user added for the sandboxes.
CREATE TABLE variables (
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- Null if all sessions of the workspace have it. One of a session comes before that.
  session_id INTEGER REFERENCES sessions (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  value TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX variables_by_name ON variables (workspace_id, ifnull(session_id, 0), name);
CREATE INDEX variables_by_session ON variables (session_id);

-- Where the user lets the sandboxes of a workspace connect to, or not.
CREATE TABLE network_rules (
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  protocol TEXT NOT NULL CHECK (protocol IN ('tcp', 'udp')),
  -- A name or an address. This computer is "localhost".
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  is_allowed INTEGER NOT NULL CHECK (is_allowed IN (0, 1)),
  PRIMARY KEY (workspace_id, protocol, host, port)
) STRICT;

-- Every sandbox has local ports of its own, so two sessions can forward the same one now.
DROP TABLE forwards;
CREATE TABLE forwards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  -- The one that something in the session listens on.
  local_port INTEGER NOT NULL,
  -- The one that the server listens on for it. Without a sandbox, no port is in both columns.
  public_port INTEGER NOT NULL UNIQUE,
  -- While this is 0, the server does not listen, but no other session can have the ports.
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  UNIQUE (session_id, local_port)
) STRICT;
