# openpocket-sync

Cloudflare **Worker + D1** backend for OpenPocket POS cloud sync. Kept entirely
separate from the Milo resources on the same account (everything is named
`openpocket-*`).

The local SQLite database on each phone stays the source of truth. This service
is a reconcile point:

- **PUSH** — a device uploads rows it changed since its last push.
- **PULL** — a device downloads its store's rows changed since its last pull.

Mutable rows resolve by **last-writer-wins** (`updated_at`, then `version`);
event/ledger rows are **insert-if-absent** (idempotent). The reconcile logic is
shared with the app via `@openpocket/database` (`SYNC_TABLES`, `upsertSql`,
`pullSql`, …) and is covered by tests in `packages/database/test/` (run
`pnpm --filter @openpocket/database test`), including a full
device → server → device round-trip.

## Endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET  | `/health` | – | liveness |
| POST | `/sync/register` | Bearer token | bind a token to a store (idempotent) |
| POST | `/sync/push` | Bearer token | upsert uploaded rows for the token's store |
| GET  | `/sync/pull?since=<cursor>` | Bearer token | rows written after the cursor (`server_seq`; an old app's ms timestamp is still accepted) |

Auth is a per-store **Bearer token**; the app generates one and the shopkeeper
shares it across their own devices. A token maps to exactly one store; a device
can only read/write its own store's rows.

## Deploy (do this when you're ready to go live)

From `apps/sync-worker/`:

```bash
pnpm install
pnpm wrangler login                 # your Cloudflare account

# 1. create the dedicated D1 database
pnpm db:create                      # prints a database_id
#    → paste that id into wrangler.toml (database_id = "...")

# 2. apply the schema to the remote D1
pnpm db:schema

# 3. deploy the Worker
pnpm deploy                         # prints https://openpocket-sync.<you>.workers.dev
```

Then in the app: **More → Cloud sync**, paste the Worker URL, tap **Generate**
for a token, and **Connect & sync**. On a second device, enter the same URL and
token and use **Restore this device from cloud**.

### Local dry run (no account changes)

```bash
pnpm db:schema:local
pnpm dev            # miniflare + local D1 at http://127.0.0.1:8787
curl http://127.0.0.1:8787/health
```

## Notes / ceilings

- The pull cursor is `server_seq`, a counter the Worker bumps once per write
  batch and stamps on every row it writes, so a phone that pushes late (offline,
  or a wrong clock) can't hide rows from other devices. Seqs start at 2^51 + 2^16,
  far above any ms timestamp, so a cursor below 2^50 is an old app's timestamp:
  answered by row time and handed back a seq cursor. Any manual SQL that edits
  synced rows must also set `server_seq = (SELECT n FROM sync_seq)` after
  `UPDATE sync_seq SET n = n + 1`, or devices already synced won't pull it.
- The push cursor (device side) is still a local row timestamp with a 30s
  overlap; it only reads the phone's own DB.
- `push` sends changed rows in one request. Fine for a shop's volume; chunk it
  if a single device ever has many thousands of unsynced rows.
- Product **images** are local files (not synced). Sync carries the catalog,
  sales, customers, credit, returns, purchases and staff — the data that matters
  for backup and multi-device. Re-add photos per device, or add image sync via
  R2 later.
