# Deploy the OpenPocket sync backend

One hosted Cloudflare Worker + D1 database serves **every** shop. Each shop is
isolated by its own sync token (the "shop code"), so you deploy this once and
all your users get one-tap cloud backup.

You run these commands yourself — your Cloudflare credentials never leave your
machine. Takes about 5 minutes.

## Prerequisites

- A Cloudflare account (free plan is fine — Workers + D1 have a free tier).
- Node and pnpm installed, and this repo checked out.

## Steps

```bash
cd apps/sync-worker

# 1. Sign in to Cloudflare (opens your browser to authorize).
npx wrangler login

# 2. Create the D1 database. This prints a "database_id = ..." line.
pnpm db:create
```

**3. Paste the printed `database_id`** into [`wrangler.toml`](./wrangler.toml),
replacing `REPLACE_WITH_D1_DATABASE_ID`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "openpocket-production"
database_id = "the-id-that-was-printed"
```

```bash
# 4. Create the tables in the remote database.
pnpm db:schema

# 5. Deploy the Worker. This prints your live URL, e.g.
#    https://openpocket-sync.<your-subdomain>.workers.dev
pnpm deploy
```

**6. Wire the app to it.** Open
[`apps/mobile/src/sync.ts`](../../apps/mobile/src/sync.ts) and paste your live
URL into `DEFAULT_SYNC_URL`:

```ts
export const DEFAULT_SYNC_URL = 'https://openpocket-sync.<your-subdomain>.workers.dev';
```

That's it. The app's **Cloud backup** screen now shows one-tap "Turn on cloud
backup" — no URL or token for users to type. Rebuild the app to pick up the URL.

## Verify

```bash
curl https://openpocket-sync.<your-subdomain>.workers.dev/health
# -> {"ok":true,"service":"openpocket-sync","tables":N}
```

## Upgrading an existing database (migrations)

`schema.sql` is always the **current** full schema: a database created from it
needs no migrations. A database created from an older `schema.sql` gets the
files in [`migrations/`](./migrations) run once each, in order, **before** the
Worker that needs them is deployed.

| File | Adds | Needed by |
|------|------|-----------|
| `0001_server_seq.sql` | `sync_seq` counter + `server_seq` column on every synced table (backfilled to 2^51) + indexes | Worker with the `server_seq` pull cursor |

### 0001: server-assigned pull cursor

Order matters — the new Worker writes `server_seq` and fails on a database
without it. The old Worker keeps working on the migrated database (new rows just
get the default seq), so migrating first is safe.

```bash
cd apps/sync-worker

# 0. (optional) back up first
npx wrangler d1 export openpocket-production --remote --output=backup-before-0001.sql

# 1. Check it isn't applied yet: this must FAIL with "no such column".
npx wrangler d1 execute openpocket-production --remote --command="SELECT server_seq FROM stores LIMIT 1"

# 2. Migrate. Run ONCE: ALTER TABLE ... ADD COLUMN errors if repeated.
pnpm db:migrate:0001

# 3. Deploy the Worker that pages pulls on server_seq.
pnpm deploy

# 4. Verify: n starts at 2251799813750784 and grows by one per push batch.
npx wrangler d1 execute openpocket-production --remote --command="SELECT n FROM sync_seq"
```

App compatibility: no app update is required. Old app versions send their
ms-timestamp cursor; the Worker answers it by row time (plus every row written
since the switch) and returns a seq cursor, which they then send back as is.
The app update (exact seq cursor, store-scoped push/restore) works against the
old and the new Worker alike, so it can ship before or after step 3.

Manual SQL that edits synced rows (like `demo-update.sql`) must now also bump
the cursor, or devices that already synced won't pull the edit:

```sql
UPDATE sync_seq SET n = n + 1;
UPDATE products SET ..., server_seq = (SELECT n FROM sync_seq) WHERE ...;
```

## Before the public launch (not needed for your own device test)

Right now any device that knows a shop code can sync — access is gated only by
the app's paywall, not the server. See
[`SUBSCRIPTION-VALIDATION.md`](./SUBSCRIPTION-VALIDATION.md) for the options to
verify the Google Play subscription on the server, the secrets each needs, and
the decisions the owner has to make. Nothing there is implemented yet.
