---
name: db-migration
description: Change the Prisma schema and create a migration safely (add/rename/remove a model or field, add an index or unique constraint). Use whenever prisma/schema.prisma needs to change or the user mentions a database, table, column or migration.
---

# Change the database schema

Postgres via Prisma 6. Schema: `prisma/schema.prisma`. Migrations: `prisma/migrations/` (committed).
Production applies them with `prisma migrate deploy` in `vercel-build`, so **every committed migration
runs against the live database on the next deploy.**

## Rules

- Never edit or delete a migration folder that's already committed. Fix mistakes with a new migration.
- Never run `prisma migrate reset`, `prisma db push --force-reset` or `migrate deploy` against
  anything but the local Docker DB without the user's explicit OK. Check `POSTGRES_PRISMA_URL` in
  `.env` points at `localhost` before running migration commands; if it doesn't, stop and ask.
- Models use `@@map("snake_case")` table names and `cuid()` string ids. Keep that.
- Relations to `Restaurant` use `onDelete: Cascade` so deleting a restaurant cleans up its rows.

## Steps

1. Start the local DB if needed: `docker compose up -d db`.
2. Edit `prisma/schema.prisma`.
3. Create and apply the migration locally:
   ```bash
   pnpm prisma migrate dev --name <short_snake_case_description>
   ```
   This also regenerates the client.
4. **Read the generated `migration.sql`.** Look for data loss:
   - A rename shows up as `DROP COLUMN` + `ADD COLUMN` (or `DROP TABLE` + `CREATE TABLE`). If the data
     must survive, rewrite it as `ALTER TABLE ... RENAME COLUMN ...` / `ALTER TABLE ... RENAME TO ...`
     before it's applied anywhere but local.
   - A new required column on a table with rows needs a `@default(...)` or a backfill step, or deploy fails.
   - Dropped columns/tables: confirm with the user that the data can go.
5. Update the code that touches the model: helpers in `server/helpers/`, types in `server/types/` and
   `app/types/`, and converters in `server/utils/restaurant-utils.ts`.
6. Unit tests that build fake model objects (e.g. `test/unit/restaurant-utils.test.ts`) declare the
   model shape by hand. Update them too.
7. Run the `verify-changes` skill. `nuxt typecheck` will catch stale Prisma types.

## Configuration instead of schema

For a small admin-tunable setting (a word list, a flag), consider a row in the existing key/value
`Configuration` model (`getConfiguration` / `updateConfiguration` in `admin-db-helper.ts`) instead of a
new column or model. That's how the parser's `ignored-metadata` and `menu-stop-words` work.
