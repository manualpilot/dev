-- What the last look for a new release found. There is no row before the first one.
CREATE TABLE update_check (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- As in "1.2.3".
  latest_version TEXT NOT NULL,
  -- In milliseconds since 1970.
  checked_at INTEGER NOT NULL
) STRICT;
