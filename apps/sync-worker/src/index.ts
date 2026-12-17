import {
  SYNC_TABLES, upsertSql, guardedChildInsertSql, rowValues, pullSql, rowStoreId, isSeqCursor, BUMP_SEQ_SQL, SEQ_START,
} from '@openpocket/database';

/** Public demo shop code (ships inside the app): anyone may pull it, nobody may push. */
const READ_ONLY_TOKENS = new Set(['XRVK2V3VQP7GFS69']);
/** Rows stamped further ahead than this would win last-writer-wins forever. */
const MAX_CLOCK_AHEAD_MS = 5 * 60_000;

export interface Env {
  DB: D1Database;
}

type Row = Record<string, unknown>;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...CORS } });

function bearer(req: Request): string {
  return (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
}

async function storeForToken(env: Env, token: string): Promise<string | null> {
  if (!token) return null;
  const row = await env.DB.prepare('SELECT store_id FROM sync_tokens WHERE token = ?').bind(token).first<{ store_id: string }>();
  return row?.store_id ?? null;
}

const bind = (v: unknown[]) => v as (string | number | null)[];

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/' || url.pathname === '/health') {
      return json({ ok: true, service: 'openpocket-sync', tables: SYNC_TABLES.length });
    }

    const token = bearer(req);

    // Bind a token to a store the first time a device connects. Idempotent for
    // the same (token, store); refuses to point an existing token elsewhere.
    if (url.pathname === '/sync/register' && req.method === 'POST') {
      const body = await req.json<{ storeId?: string }>().catch(() => ({} as { storeId?: string }));
      const storeId = body.storeId;
      if (!token || !storeId) return json({ error: 'token and storeId are required' }, 400);
      const existing = await storeForToken(env, token);
      if (existing && existing !== storeId) return json({ error: 'token already bound to another store' }, 409);
      if (!existing) {
        // A store already linked to a shop code can't be claimed with a new one —
        // otherwise anyone who learns a store id could read and write its data.
        const claimed = await env.DB.prepare('SELECT 1 AS x FROM sync_tokens WHERE store_id = ?').bind(storeId).first();
        if (claimed) return json({ error: 'This shop is already linked to a different shop code. Use "Link a device" with that code.' }, 409);
        await env.DB.prepare('INSERT INTO sync_tokens (token, store_id, created_at) VALUES (?,?,?)')
          .bind(token, storeId, Date.now()).run();
      }
      return json({ ok: true, storeId });
    }

    const storeId = await storeForToken(env, token);
    if (!storeId) return json({ error: 'unauthorized' }, 401);

    // Upsert rows uploaded by a device. Parents before children; cross-store
    // rows are rejected. Mutable rows resolve by last-writer-wins (in the SQL);
    // append rows are inserted only if absent. Each table's batch is one
    // transaction that first bumps sync_seq, so every row it writes gets a seq
    // higher than anything already committed (the pull cursor).
    if (url.pathname === '/sync/push' && req.method === 'POST') {
      if (READ_ONLY_TOKENS.has(token)) return json({ error: 'the demo shop is read-only' }, 403);
      const latest = Date.now() + MAX_CLOCK_AHEAD_MS;
      const body = await req.json<{ tables?: Record<string, Row[]> }>().catch(() => ({} as { tables?: Record<string, Row[]> }));
      const tables = body.tables ?? {};
      let applied = 0;
      for (const t of SYNC_TABLES) {
        const rows = tables[t.name];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const scope = t.scope;
        const stmt = env.DB.prepare(scope.kind === 'parent' ? guardedChildInsertSql(t) : upsertSql(t, true));
        const batch = [] as D1PreparedStatement[];
        for (const row of rows) {
          if (!(Number(row[t.timeColumn]) <= latest)) continue; // missing or far-future time
          if (scope.kind === 'parent') {
            // child rows: written only if their parent row is this store's
            batch.push(stmt.bind(...bind([...rowValues(t, row), row[scope.fk] ?? null, storeId])));
            continue;
          }
          if (rowStoreId(t, row) !== storeId) continue; // never write another store's data
          batch.push(stmt.bind(...bind(rowValues(t, row))));
        }
        if (batch.length) { await env.DB.batch([env.DB.prepare(BUMP_SEQ_SQL), ...batch]); applied += batch.length; }
      }
      return json({ ok: true, applied, serverTime: Date.now() });
    }

    // Return this store's rows written after `since`. The cursor is the highest
    // server_seq returned, so the device asks for strictly newer writes next
    // time, however wrong the pushing device's clock was. A `since` below
    // SEQ_FLOOR is an old app's ms-timestamp cursor (or 0): answered by row time
    // (plus all rows written since the switch) and handed back a seq cursor of
    // at least SEQ_START — safe, since every seq-stamped row is above it and
    // this read included them all. All tables are read in ONE batch (one
    // transaction), so a push landing mid-pull can't leave a gap behind the cursor.
    if (url.pathname === '/sync/pull' && req.method === 'GET') {
      const since = Number(url.searchParams.get('since') ?? '0') || 0;
      const legacy = !isSeqCursor(since);
      const results = await env.DB.batch<Row>(
        SYNC_TABLES.map((t) => env.DB.prepare(pullSql(t, legacy)).bind(storeId, since)),
      );
      const out: Record<string, Row[]> = {};
      let cursor = legacy ? SEQ_START : since;
      SYNC_TABLES.forEach((t, i) => {
        const rows = results[i]?.results ?? [];
        out[t.name] = rows;
        for (const r of rows) {
          const seq = Number(r.server_seq);
          if (Number.isFinite(seq) && seq > cursor) cursor = seq;
        }
      });
      return json({ ok: true, tables: out, cursor });
    }

    return json({ error: 'not found' }, 404);
  },
};
