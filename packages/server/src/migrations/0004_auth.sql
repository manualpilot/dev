-- The password for the web app, as an Argon2 hash. Nobody can log in while there is none.
CREATE TABLE password (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hash TEXT NOT NULL
) STRICT;

-- The browsers that are logged in.
CREATE TABLE logins (
  -- The SHA-256 of the token in the cookie, as hexadecimal digits.
  token_hash TEXT PRIMARY KEY,
  -- In milliseconds since 1970.
  renewed_at INTEGER NOT NULL
) STRICT;

-- Another password logs out all browsers, also when it is changed by hand.
CREATE TRIGGER password_added AFTER INSERT ON password BEGIN DELETE FROM logins; END;
CREATE TRIGGER password_changed AFTER UPDATE ON password BEGIN DELETE FROM logins; END;
CREATE TRIGGER password_removed AFTER DELETE ON password BEGIN DELETE FROM logins; END;

-- The wrong passwords in a row from each range of IP addresses. Three ban the range, until its row is deleted.
CREATE TABLE failed_logins (
  -- As in "192.0.2.0/24" or "2001:db8::/64".
  ip_range TEXT PRIMARY KEY,
  count INTEGER NOT NULL
) STRICT;
