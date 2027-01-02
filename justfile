# The state of the development server.
database := "data/mp-dev.sqlite"

compose := "docker compose --file datasets/compose.yaml"

# For a recipe that runs others, with the same database.
just := quote(just_executable()) + " database=" + quote(database)

# An absolute path is the same file for every session.
sqlite_file := justfile_directory() / "data/shop.sqlite"

# In SQL, and as the server writes them, so that it finds the same ones if they are added there.
sqlite_options := "json_object('file', '" + sqlite_file + "')"
postgres_options := "json_object('host', '127.0.0.1', 'port', 15432, 'user', 'postgres', 'password', 'test', 'database', 'shop')"
mysql_options := "json_object('host', '127.0.0.1', 'port', 13306, 'user', 'root', 'password', 'test', 'database', 'shop')"
mariadb_options := "json_object('host', '127.0.0.1', 'port', 13307, 'user', 'root', 'password', 'test', 'database', 'shop')"
redis_options := "json_object('host', '127.0.0.1', 'port', 16379, 'password', 'test', 'database', 0)"
valkey_options := "json_object('host', '127.0.0.1', 'port', 16380, 'password', 'test', 'database', 0)"

[private]
default:
    @just --list --unsorted

# Create all test datasets anew, add them as data sources, and remove them again on Ctrl+C
[no-exit-message]
datasets: check-database
    #!/usr/bin/env bash
    set -euo pipefail
    down() {
      trap "" HUP INT TERM
      # A terminal that was closed is not there to write to, which would end this.
      echo || exec &> /dev/null
      # In a session of its own, another Ctrl+C does not stop it halfway.
      setsid --wait {{ just }} datasets-down
    }
    # Also if something below fails.
    trap down EXIT
    {{ just }} start
    {{ just }} sqlite fill-postgres fill-mysql fill-mariadb fill-redis fill-valkey
    echo "The datasets are there until Ctrl+C"
    {{ compose }} logs --follow --tail 0

# Create the SQLite dataset anew and add it as a data source
sqlite: check-database && (add "sqlite" "sqlite" sqlite_options)
    rm -f "{{ sqlite_file }}"
    sqlite3 -bail "{{ sqlite_file }}" < datasets/sqlite.sql

# Start Postgres with a new dataset and add it as a data source
postgres: check-database (start "postgres") fill-postgres

[private]
fill-postgres: && (add "postgres" "postgres" postgres_options)
    {{ compose }} exec -T postgres psql --quiet --output /dev/null --set ON_ERROR_STOP=1 -U postgres shop < datasets/postgres.sql

# Start MySQL with a new dataset and add it as a data source
mysql: check-database (start "mysql") fill-mysql

[private]
fill-mysql: && (add "mysql" "mysql" mysql_options)
    {{ compose }} exec -T --env MYSQL_PWD=test mysql mysql shop < datasets/mysql.sql

# Start MariaDB with a new dataset and add it as a data source
mariadb: check-database (start "mariadb") fill-mariadb

[private]
fill-mariadb: && (add "mariadb" "mysql" mariadb_options)
    cat datasets/mysql.sql datasets/mariadb.sql | {{ compose }} exec -T --env MYSQL_PWD=test mariadb mariadb shop

# Start Redis with a new dataset and add it as a data source
redis: check-database (start "redis") fill-redis

[private]
fill-redis: && (add "redis" "redis" redis_options)
    cat datasets/valkey.lua datasets/redis.lua | {{ compose }} exec -T redis redis-cli -e --eval /dev/stdin

# Start Valkey with a new dataset and add it as a data source
valkey: check-database (start "valkey") fill-valkey

[private]
fill-valkey: && (add "valkey" "redis" valkey_options)
    {{ compose }} exec -T valkey valkey-cli -e --eval /dev/stdin < datasets/valkey.lua

# Remove the test datasets, with their servers and data sources
datasets-down: check-database (remove "sqlite" sqlite_options) (remove "postgres" postgres_options) (remove "mysql" mysql_options) (remove "mysql" mariadb_options) (remove "redis" redis_options) (remove "redis" valkey_options)
    {{ compose }} down --volumes
    rm -f "{{ sqlite_file }}"

# All of them if none is given, without what was in them before.
[private]
start *services:
    {{ compose }} rm --stop --force --volumes {{ services }}
    {{ compose }} up --detach --wait {{ services }}

# To every workspace, but a sandbox never has the data directory. A page that is open shows it after a reload.
[private]
add name kind options:
    sqlite3 -bail -cmd ".timeout 5000" "{{ database }}" "INSERT INTO data_sources (workspace_id, kind, name, options) \
      SELECT id, '{{ kind }}', 'shop ({{ name }})', {{ options }} FROM workspaces \
      WHERE NOT (sandbox AND '{{ kind }}' = 'sqlite') ON CONFLICT DO NOTHING"

[private]
remove kind options:
    sqlite3 -bail -cmd ".timeout 5000" -cmd "PRAGMA foreign_keys = ON" "{{ database }}" \
      "DELETE FROM data_sources WHERE kind = '{{ kind }}' AND options = {{ options }}"

# SQLite would make a new file.
[private]
check-database:
    @test -f "{{ database }}" || { echo "There is no {{ database }} yet, which 'bun run dev' makes" >&2; exit 1; }
