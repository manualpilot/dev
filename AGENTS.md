# Agent notes

## User interface

The UI must be clean and free of clutter. Do not add explanatory text (descriptions, hints, help text) unless it is
explicitly requested.

## Database and migrations

The server keeps its state in SQLite: `data/develop.sqlite` in development, and `~/.config/mp-develop/develop.sqlite`
in production, next to the worktrees (set `DATABASE_PATH` for another file).
The schema is the migrations in `packages/server/src/migrations/`, which run when the server starts. `user_version`
in the database is the number of migrations that it has had.

- **A migration that is not committed yet is updated in place.** While the branch is dirty, all of its schema
  changes go in that one migration. Do not add a second one.
- **Existing databases are updated in place too.** The server does not run a migration again after an edit, so
  make the same change by hand in the databases that already had it, e.g. with `sqlite3 data/develop.sqlite`. Do
  not delete them or change `user_version`.
- **A committed migration is never edited.** After that, any schema change needs a new migration: add the next
  numbered `.sql` file, and put it at the end of the list in `packages/server/src/migrations/index.ts`.
