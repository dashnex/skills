# Database: models, queries, migrations

Read before you add a table, change a schema, write a migration or a query. DashNex runs on Cloudflare D1 (SQLite) through Drizzle ORM; its constraints decide what a migration may do.

## Contents

- [How the database is shared](#how-the-database-is-shared)
- [Models](#models)
- [Queries](#queries)
- [Migrations](#migrations)
- [TypeScript migrations](#typescript-migrations)
- [Cloudflare D1 constraints](#cloudflare-d1-constraints)
- [Changing a schema safely](#changing-a-schema-safely)
- [Rolling back](#rolling-back)
- [Commands](#commands)
- [Checklist](#checklist)

## How the database is shared

- Every module and the app itself use **one** D1 database, the `CORE_DB` binding. `getDatabase()` from `@dashnex/core` (server only) returns a `DrizzleD1Database` over it.
- Tables of all installed modules live side by side. Name yours with a prefix unique to your module (platform modules use `contact_*`, `inbox_*`, `instrachat_*`, `auth_*`, `core_*`). For a module `@acme/crm`, use e.g. `acme_crm_deals`. Prefix indexes the same way.
- Read and write **only your own tables**. For another module's data, import the service it exports (`getContacts()` from `@dashnex/contacts`, …) or listen to its events ([events.md](events.md)). Do not query or join another module's tables: their schema is not a contract.
- A module can declare an extra D1 database of its own as a binding; see [bindings.md](bindings.md). Everything below applies to it too.

## Models

Models live in `src/models/<name>.model.ts`. Export every model from the server entry (`src/server.ts`).

```ts
// src/models/deal.model.ts
import { sql } from 'drizzle-orm'
import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core'
import { createId } from '@paralleldrive/cuid2'
import { date } from '@dashnex/core'

export const deals = sqliteTable('acme_crm_deals', {
  id: text('id').primaryKey().$defaultFn(() => createId()),
  contactId: text('contact_id').notNull(),
  title: text('title').notNull(),
  status: text('status').notNull().default('open'),          // value list as text, no CHECK
  amountCents: integer('amount_cents').notNull().default(0),
  isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
  meta: text('meta', { mode: 'json' }).$type<Record<string, string>>(),
  tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  createdAt: date('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt: date('updated_at').notNull().$defaultFn(() => new Date()),
}, (table) => [
  index('idx_acme_crm_deals_contact_status').on(table.contactId, table.status),
])

export type Deal = typeof deals.$inferSelect
export type NewDeal = typeof deals.$inferInsert
```

| Rule | Why |
|------|-----|
| Primary keys: `text` + `createId()` from `@paralleldrive/cuid2` (a peer dependency). | Unguessable, no autoincrement collisions across environments. |
| Dates: `date('col')` from `@dashnex/core`. Stored as ISO 8601 `TEXT`, read back as `Date`. | One date format across all modules; ISO strings sort and compare lexicographically. |
| Booleans: `integer('col', { mode: 'boolean' })`. | SQLite has no boolean type. |
| JSON: `text('col', { mode: 'json' }).$type<T>()`. | SQLite has no JSON column type. |
| Column names `snake_case`, TypeScript keys `camelCase`. | Platform convention. |
| Value lists (statuses, types): plain `text`, validated with zod. Never a SQL `CHECK` for them. | Adding a value to a `CHECK` needs a table rebuild, which D1 makes dangerous (below). |
| Index every column you filter or join on; composite indexes in filter order. | D1 bills and limits by rows read. |
| Export `$inferSelect` and `$inferInsert` types. | Services and schemas reuse them. |

The model and the migration are written by hand and must match: Drizzle does not generate DashNex migrations.

## Queries

```ts
import { getDatabase } from '@dashnex/core'
import { and, eq, sql, inArray } from 'drizzle-orm'
import { deals } from '../models/deal.model.js'

const db = await getDatabase()

const open = await db.select().from(deals)
  .where(and(eq(deals.contactId, contactId), eq(deals.status, 'open')))
  .limit(50)

const [created] = await db.insert(deals).values({ contactId, title }).returning()

const [{ total, won }] = await db.select({
  total: sql<number>`count(*)`,
  won: sql<number>`sum(case when ${deals.status} = 'won' then 1 else 0 end)`,
}).from(deals)
```

- Keep queries in services (`src/services/*.service.ts`), not in route handlers. See [best-practices.md](best-practices.md).
- Count with `count(*)`, never by loading rows. Combine similar counts into one query with `sum(case when … then 1 else 0 end)`.
- No N+1: one query with `JOIN` / `GROUP BY` / `inArray`, not a query per row.
- Never `sql.raw()` with interpolated values. The `sql` tagged template binds parameters: `` sql`created_at >= ${start}` ``.
- Several writes that must succeed or fail together: `db.batch([...])`. A batch runs as one implicit transaction. `BEGIN`, `COMMIT`, `SAVEPOINT` and `db.transaction()` do not work on D1.

```ts
await db.batch([
  db.insert(deals).values(deal),
  db.insert(dealItems).values(items),
] as const)
```

- Race-proof without transactions: let a `UNIQUE` index or a guarded `UPDATE … WHERE quantity_used < quantity_granted` decide, then check the affected rows.
- Errors: let them propagate. Core's `core.error` listener maps `UNIQUE constraint failed` to 409, `NOT NULL` and `FOREIGN KEY` failures to 400 and any other database failure to 500. Throw `HttpError(message, status)` from `@dashnex/core` for your own errors.
- Tests: pass a Drizzle database backed by in-memory SQLite to functions that accept one (core's rate limiter does), or shim `db.batch()` when the test driver lacks it. See [development.md](development.md).

## Migrations

Put migrations in the module's `migrations/` folder (the app has its own `migrations/` too). They are published with the package and run by `dashnex db migrate`.

```sql
-- migrations/001_create_deals.sql
CREATE TABLE IF NOT EXISTS acme_crm_deals (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  meta TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_acme_crm_deals_contact_status ON acme_crm_deals(contact_id, status);
```

How they run:

- Files: `NNN_name.sql`, or `NNN_name.ts` (also `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`). Both kinds are sorted together by filename within a module. Zero-pad the number (`001_`, `002_`).
- Order across modules: `core`, `auth`, `system`, `contacts`, `emails`, `products`, `offers`, then every other module alphabetically, then the app. Your migrations can rely on platform tables existing.
- Each applied file is recorded in the `migrations` table as `(module, filename)`. **Never rename, renumber or edit a released migration**: a renamed file runs again, an edited one never re-runs. Fix forward with a new file.
- The run stops at the first failing migration. A failed migration is not recorded, so the next run retries it.
- Locally (since `@dashnex/core` 1.8.2) a `.sql` file runs as one D1 batch and is rolled back when a statement fails. Do not rely on that for `--remote`, and TypeScript migrations are **never** atomic (below).
- Merge all migrations of one feature or pull request into a single file before release.
- Write every statement to be safe to re-run: `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `INSERT OR IGNORE`.
- `dashnex check` and the pre-push check of `dashnex app push` run `dashnex db migrate` against the local database.

## TypeScript migrations

Since `@dashnex/core` 1.5.0 (first registry release 1.6.0): for backfills or anything that needs logic.

```ts
// migrations/002_backfill_deal_titles.ts
import type { MigrationContext } from '@dashnex/types'

export async function up(ctx: MigrationContext) {
  const columns = await ctx.query<{ name: string }>('PRAGMA table_info(acme_crm_deals)')
  if (!columns.some((c) => c.name === 'slug')) {
    await ctx.execute('ALTER TABLE acme_crm_deals ADD COLUMN slug TEXT')
  }
  await ctx.execute(
    "UPDATE acme_crm_deals SET slug = lower(replace(title, ' ', '-')) WHERE slug IS NULL",
  )
  ctx.log('slugs backfilled')
}

export async function down(ctx: MigrationContext) {
  await ctx.execute('ALTER TABLE acme_crm_deals DROP COLUMN slug')
}
```

| `MigrationContext` member | Meaning |
|---------------------------|---------|
| `execute(sql, params?)` | Runs one or more statements; throws on any error, including `UNIQUE` failures. Discards result rows (a `RETURNING` clause returns nothing locally). |
| `query<T>(sql, params?)` | Runs one read statement (`SELECT`, `WITH … SELECT`, `PRAGMA`, `EXPLAIN`, `VALUES`) and returns rows. |
| `isRemote` | `true` with `--remote`. |
| `module`, `filename` | Where the migration comes from. |
| `log(message)` | Prints `[module:filename] message`. |

- Placeholders `?` or `?1`, `?2`. Params: `string | number | bigint | boolean | null | Date`. Never interpolate values into SQL.
- Export `up` and optional `down` (named exports, or a default `{ up, down }`). Import the type from `@dashnex/types` (also re-exported by `@dashnex/core`).
- Self-contained: import npm packages only, never `../src/...`. Published packages ship `dist/` and `migrations/`, not `src/`.
- Runs in the CLI's Node process, not in the worker: no Drizzle instance, no D1 binding, no `getDatabase()`, no `process.env` of the app. Only SQL text is sent, identically locally and with `--remote`.
- Not transactional: if `up()` throws half-way, the statements already run stay applied and the migration runs again next time. Guard each step (check `PRAGMA table_info` before `ADD COLUMN`, `WHERE … IS NULL` on backfills).
- Prefer one set-based `UPDATE` over a loop of per-row updates.
- Drizzle's standalone `QueryBuilder` can generate SQL, but `select({ n: … })` keys are not SQL aliases: add `.as('n')` or read the real column names from `ctx.query` rows.
- Write `down()` whenever the change is reversible; `dashnex db rollback` only reverts migrations that have it.

## Cloudflare D1 constraints

| Constraint | What to do |
|-----------|-----------|
| **Do not rename tables** (`ALTER TABLE … RENAME TO`), including the SQLite "create `x_new`, copy, drop `x`, rename `x_new` to `x`" rebuild. Marketplace rule; reviewers reject it. | Keep the table name forever. For a new shape, create a new table and leave the old one in place (see below). |
| Foreign keys are always enforced. `PRAGMA foreign_keys = OFF` has no effect; `PRAGMA defer_foreign_keys = on` only defers checks and does **not** stop `ON DELETE CASCADE`. | Never `DROP TABLE` or bulk-`DELETE` a table other tables reference with `ON DELETE CASCADE`: the children are deleted too. Renaming a table also rewrites the `REFERENCES` of other tables to the new name. |
| No transactions (`BEGIN`/`SAVEPOINT`). | `db.batch()` for atomic multi-statement writes; idempotent, re-runnable steps elsewhere. |
| 100 bound parameters per query. | Chunk `inArray(...)` lists and multi-row inserts (rows × columns ≤ 100). |
| 100 KB per SQL statement, 2 MB per row, 100 columns per table. | Split large inserts; store big blobs in Storage (R2), not in rows. |
| 30 s per query; 1000 queries per worker invocation (`db.batch()` counts as one). | Paginate scans; move bulk work to a queue ([queues.md](queues.md)). |
| One database serves the whole app and processes queries one at a time. | Index filters, fetch only needed columns, avoid full scans on hot paths. |
| Old code keeps running against the migrated database until the new version is live, and an owner can roll a module back to an older version without undoing its migrations. | Make every migration backward compatible: add, never remove or repurpose, in the same release. |

## Changing a schema safely

| Change | Do | Do not |
|--------|----|--------|
| New column | `ALTER TABLE t ADD COLUMN c …` nullable or with a `DEFAULT`. | `NOT NULL` without a default on a table with rows. |
| Drop a column | Stop using it in code; drop it in a later release with `ALTER TABLE t DROP COLUMN c` (fails if indexed or part of a key: drop the index first). | Drop in the same release that stops writing it. |
| Rename a column | Add the new column, backfill, read new with fallback to old; drop the old one much later. `ALTER TABLE … RENAME COLUMN` is valid SQLite but breaks the running old version. | Rename in place. |
| Make a column nullable, change its type, add or drop a constraint | Create a new table (`acme_crm_deals_v2`), copy rows with `INSERT … SELECT`, switch the model and code to it. **Leave the old table in place**; drop it, if ever, in a later release once nothing references it. | Rebuild-and-rename; drop the old table in the same migration. |
| New value in a status list | Nothing in SQL (it is `text`); update the zod schema. | `CHECK (status IN (…))`. |
| New index | `CREATE INDEX IF NOT EXISTS`. A new `UNIQUE` index fails when duplicates exist: clean them in the same migration first. | Assume existing data is clean. |
| Fix data | TypeScript migration with guarded, set-based updates. | Rewrite a released migration. |

## Rolling back

```bash
dashnex db rollback                                  # app's newest revertable migration (local)
dashnex db rollback --steps 2                        # app's two newest
dashnex db rollback --module @acme/crm               # a module's newest (@dashnex/* also by short name: example)
dashnex db rollback --name @acme/crm:002_backfill_deal_titles.ts   # exactly this one
dashnex db rollback --remote                         # remote; asks to confirm unless --ci
```

- Since `@dashnex/core` 1.8.0, without `--module` only the app's own migrations are touched.
- Only TypeScript migrations with `down()` are reverted. `.sql` migrations and those without `down()` stay applied, do not count toward `--steps`, and are listed as "Kept (cannot be undone)" when newer than a reverted one. Write `down()` so it does not depend on later migrations being undone.
- `--name` takes the name `db migrate` prints (`module:filename`, or the bare filename for the app); it cannot be combined with `--steps` or `--module`.
- Since `@dashnex/core` 1.22.2: a `--module` that is neither installed nor has applied migrations is an error; when fewer than `--steps` migrations can be reverted, it reverts those and prints how many; with `--name`, newer migrations of that module are listed as "Applied later (still applied)", and a name that is not applied gets a `module:filename` suggestion if a similar one is.

## Commands

| Command | Does |
|---------|------|
| `dashnex db create [--remote]` | Creates the database. |
| `dashnex db migrate [--remote]` | Runs pending migrations of all installed modules and the app. |
| `dashnex db rollback [--steps n] [--module m] [--name n] [--remote] [--ci]` | See above. |
| `dashnex db execute [binding] [--local\|--remote] [--command sql\|--file path] [--json]` | Runs SQL; `binding` defaults to `CORE_DB`. |
| `dashnex db export [binding] [--local\|--remote] [--output path]` | Dumps the database as `.sql`. |

Run them from the app folder. These commands come from `@dashnex/core`. See [cli.md](cli.md).

## Checklist

1. Table and index names carry your module prefix; no access to other modules' tables.
2. Model and `CREATE TABLE` match column for column; dates via `date()`, ids via `createId()`.
3. One migration file per feature; idempotent statements; no released file edited or renamed.
4. No `CHECK` value lists, no transactions, no table renames, no drop of a referenced or replaced table.
5. Each release's schema still works with the previous release's code.
6. TypeScript migrations: self-contained, parameterised, re-runnable, with `down()` when reversible.
7. Queries indexed, counted with `count(*)`, no N+1, no `sql.raw()` with values, parameter lists ≤ 100.
