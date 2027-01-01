-- Whether the server of a data source for MySQL is MariaDB. That shows when its schema is read, so it is 0 until then.
ALTER TABLE data_sources ADD COLUMN is_mariadb INTEGER NOT NULL DEFAULT 0 CHECK (is_mariadb IN (0, 1));
