import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {
  MIGRATIONS, runMigrations, type SqlExecutor,
  SYNC_TABLES, upsertSql, guardedChildInsertSql, rowValues, pullSql, changedSinceSql, rowStoreId,
  BUMP_SEQ_SQL, isSeqCursor, SEQ_BACKFILL, SEQ_START,
} from '../src/index.ts';

// End-to-end simulation of the sync engine: a device pushes to the "server"
// (D1 is SQLite too), another device pulls. Uses the SAME SQL the Worker and
// app use, so it proves the real reconcile behaviour, not a mock.

function adapter(db: DatabaseSync): SqlExecutor {
  return { exec: async (s) => { db.exec(s); }, select: async <T>(s: string) => db.prepare(s).all() as T[] };
}
async function makeDb() { const db = new DatabaseSync(':memory:'); await runMigrations(adapter(db), MIGRATIONS); return db; }
const workerFile = (f: string) => readFileSync(new URL(`../../../apps/sync-worker/${f}`, import.meta.url), 'utf8');
/** The Worker's D1 database, from its real schema.sql. */
function makeServer() { const db = new DatabaseSync(':memory:'); db.exec(workerFile('schema.sql')); return db; }
const bind = (v: unknown[]) => v as (string | number | null)[];
const tableOf = (n: string) => SYNC_TABLES.find((t) => t.name === n)!;

function put(db: DatabaseSync, name: string, row: Record<string, unknown>) {
  const t = tableOf(name);
  db.prepare(upsertSql(t)).run(...bind(rowValues(t, row)));
}

// Mirror of the Worker's push handler: one transaction per table, seq bumped first.
function serverPush(server: DatabaseSync, storeId: string, tables: Record<string, Record<string, unknown>[]>) {
  for (const t of SYNC_TABLES) {
    const rows = tables[t.name] ?? [];
    if (!rows.length) continue;
    server.exec('BEGIN'); server.exec(BUMP_SEQ_SQL);
    for (const row of rows) {
      if (t.scope.kind === 'parent') {
        server.prepare(guardedChildInsertSql(t)).run(...bind([...rowValues(t, row), row[t.scope.fk] ?? null, storeId]));
        continue;
      }
      if (rowStoreId(t, row) !== storeId) continue; // reject cross-store
      server.prepare(upsertSql(t, true)).run(...bind(rowValues(t, row)));
    }
    server.exec('COMMIT');
  }
}
// Mirror of the Worker's pull handler.
function serverPull(server: DatabaseSync, storeId: string, since: number) {
  const out: Record<string, Record<string, unknown>[]> = {};
  const legacy = !isSeqCursor(since);
  let cursor = legacy ? SEQ_START : since;
  for (const t of SYNC_TABLES) {
    const rows = server.prepare(pullSql(t, legacy)).all(storeId, since) as Record<string, unknown>[];
    out[t.name] = rows;
    for (const r of rows) { const seq = Number(r.server_seq); if (seq > cursor) cursor = seq; }
  }
  return { tables: out, cursor };
}
// Mirror of the app's push gather.
function devicePush(device: DatabaseSync, since: number, storeId = 's1') {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const t of SYNC_TABLES) {
    const rows = device.prepare(changedSinceSql(t)).all(storeId, since) as Record<string, unknown>[];
    if (rows.length) tables[t.name] = rows;
  }
  return tables;
}
// Mirror of the app's pull apply.
function deviceApply(device: DatabaseSync, tables: Record<string, Record<string, unknown>[]>) {
  for (const t of SYNC_TABLES) for (const row of tables[t.name] ?? []) device.prepare(upsertSql(t)).run(...bind(rowValues(t, row)));
}

const store = (id: string, name: string, u: number) => ({ id, name, currency_code: 'PKR', currency_locale: 'en-PK', currency_decimals: 2, address: null, phone: null, created_at: 0, updated_at: u, device_id: 'A', version: 1 });
const product = (id: string, s: string, name: string, price: number, u: number, v = 1, dev = 'A') => ({ id, store_id: s, category_id: null, name, sku: null, barcode: null, cost_price: 0, selling_price: price, unit: 'unit', track_inventory: 1, low_stock_threshold: null, tax_bps: 0, image_uri: null, active: 1, created_at: 0, updated_at: u, deleted_at: null, device_id: dev, version: v });

test('a full store round-trips device -> server -> new device', async () => {
  const A = await makeDb(), server = makeServer(), B = await makeDb();
  put(A, 'stores', store('s1', 'Bin Hashim', 100));
  put(A, 'products', product('p1', 's1', 'Cola', 5000, 100));
  const sale = { id: 'sale1', store_id: 's1', invoice_no: 'INV-1', customer_id: null, cashier_id: null, staff_id: null, status: 'completed', subtotal: 5000, discount_total: 0, tax_total: 0, grand_total: 5000, note: null, sold_at: 120, created_at: 120, updated_at: 120, device_id: 'A', version: 1 };
  put(A, 'sales', sale);
  put(A, 'sale_items', { id: 'si1', sale_id: 'sale1', product_id: 'p1', product_name_snapshot: 'Cola', sku_snapshot: null, unit_cost: 0, unit_price: 5000, quantity: 1, discount: 0, tax: 0, line_total: 5000, created_at: 120, device_id: 'A' });
  put(A, 'payments', { id: 'pay1', sale_id: 'sale1', type: 'cash', display_name: null, amount: 5000, created_at: 120, device_id: 'A' });

  // A pushes everything, B (fresh) pulls it.
  serverPush(server, 's1', devicePush(A, 0));
  const pulled = serverPull(server, 's1', 0);
  deviceApply(B, pulled.tables);

  assert.equal((B.prepare(`SELECT name FROM stores WHERE id='s1'`).get() as any).name, 'Bin Hashim');
  assert.equal((B.prepare(`SELECT COUNT(*) c FROM products WHERE store_id='s1'`).get() as any).c, 1);
  assert.equal((B.prepare(`SELECT COUNT(*) c FROM sale_items WHERE sale_id='sale1'`).get() as any).c, 1);
  assert.equal((B.prepare(`SELECT amount FROM payments WHERE id='pay1'`).get() as any).amount, 5000);
});

test('concurrent edits reconcile by last-writer-wins through the server', async () => {
  const A = await makeDb(), server = makeServer(), B = await makeDb();
  put(A, 'stores', store('s1', 'Shop', 100));
  put(A, 'products', product('p1', 's1', 'Cola', 5000, 100));
  serverPush(server, 's1', devicePush(A, 0));
  deviceApply(B, serverPull(server, 's1', 0).tables);

  // B edits price at t=200; A edits name at t=300 (later wins on its fields).
  put(B, 'products', product('p1', 's1', 'Cola', 4000, 200, 2, 'B'));
  put(A, 'products', product('p1', 's1', 'Coca-Cola', 5500, 300, 2, 'A'));
  serverPush(server, 's1', devicePush(B, 100));
  serverPush(server, 's1', devicePush(A, 100));

  const serverRow = server.prepare(`SELECT name, selling_price, updated_at FROM products WHERE id='p1'`).get() as any;
  assert.equal(serverRow.name, 'Coca-Cola');       // A's later write wins
  assert.equal(serverRow.selling_price, 5500);
  assert.equal(serverRow.updated_at, 300);

  // Both devices converge after pulling.
  deviceApply(A, serverPull(server, 's1', 0).tables);
  deviceApply(B, serverPull(server, 's1', 0).tables);
  assert.equal((A.prepare(`SELECT name FROM products WHERE id='p1'`).get() as any).name, 'Coca-Cola');
  assert.equal((B.prepare(`SELECT name FROM products WHERE id='p1'`).get() as any).name, 'Coca-Cola');
});

test('server rejects rows belonging to another store', async () => {
  const server = makeServer();
  // Attacker on store s1 tries to push a product owned by s2.
  serverPush(server, 's1', { stores: [store('s1', 'Mine', 10)], products: [product('evil', 's2', 'Hack', 1, 10)] });
  assert.equal((server.prepare(`SELECT COUNT(*) c FROM products WHERE id='evil'`).get() as any).c, 0);
  assert.equal((server.prepare(`SELECT COUNT(*) c FROM stores WHERE id='s1'`).get() as any).c, 1);
});

const ids = (p: { tables: Record<string, Record<string, unknown>[]> }, table: string) =>
  (p.tables[table] ?? []).map((r) => r.id).sort();

// The bug server_seq fixes: a phone offline for an hour pushes rows stamped an
// hour ago. A device whose cursor is already past that time must still get them.
test('rows pushed late with old device timestamps are still pulled', async () => {
  const server = makeServer();
  const HOUR = 3_600_000, now = 1_800_000_000_000;
  serverPush(server, 's1', { stores: [store('s1', 'Shop', now - 2 * HOUR)] });
  serverPush(server, 's1', { products: [product('fresh', 's1', 'Fresh', 1, now)] });

  const first = serverPull(server, 's1', 0); // B syncs now
  assert.deepEqual(ids(first, 'products'), ['fresh']);
  assert.ok(isSeqCursor(first.cursor));

  // Phone C comes back online and pushes a sale it rang up an hour ago.
  serverPush(server, 's1', { products: [product('offline', 's1', 'Offline', 1, now - HOUR, 1, 'C')] });

  const next = serverPull(server, 's1', first.cursor);
  assert.deepEqual(ids(next, 'products'), ['offline']);
  assert.ok(next.cursor > first.cursor);
  // and nothing is re-sent once caught up
  assert.equal(Object.values(serverPull(server, 's1', next.cursor).tables).flat().length, 0);
});

test('child rows get their own seq and pull past the cursor', async () => {
  const server = makeServer();
  const sale = { id: 'sale1', store_id: 's1', invoice_no: 'INV-1', customer_id: null, cashier_id: null, staff_id: null, status: 'completed', subtotal: 5, discount_total: 0, tax_total: 0, grand_total: 5, note: null, sold_at: 10, created_at: 10, updated_at: 10, device_id: 'A', version: 1 };
  serverPush(server, 's1', { stores: [store('s1', 'Shop', 1)], sales: [sale] });
  const c = serverPull(server, 's1', 0).cursor;
  serverPush(server, 's1', { payments: [{ id: 'pay-late', sale_id: 'sale1', type: 'cash', display_name: null, amount: 5, created_at: 1, device_id: 'C' }] });
  assert.deepEqual(ids(serverPull(server, 's1', c), 'payments'), ['pay-late']);
});

test('an upsert that loses last-writer-wins keeps its seq (not re-sent)', async () => {
  const server = makeServer();
  serverPush(server, 's1', { stores: [store('s1', 'Shop', 1)], products: [product('p1', 's1', 'New', 1, 500)] });
  const c = serverPull(server, 's1', 0).cursor;
  serverPush(server, 's1', { products: [product('p1', 's1', 'STALE', 1, 100)] });
  assert.equal(Object.values(serverPull(server, 's1', c).tables).flat().length, 0);
});

// Old app versions keep sending their ms-timestamp cursor (minus a 30 s overlap).
test('an old app timestamp cursor is answered by time, then moves onto seq', async () => {
  // A server migrated from before server_seq: existing rows carry SEQ_BACKFILL.
  const server = await makeDb();
  put(server, 'stores', store('s1', 'Shop', 1000));
  put(server, 'products', product('seen', 's1', 'Seen', 1, 1000));
  put(server, 'products', product('unseen', 's1', 'Unseen', 1, 3000));
  server.exec(workerFile('migrations/0001_server_seq.sql'));
  // After the switch, a late push stamped before the old app's cursor.
  serverPush(server, 's1', { products: [product('late', 's1', 'Late', 1, 1500, 1, 'C')] });

  const legacy = serverPull(server, 's1', 2000); // old app: cursor was 2000 ms
  assert.deepEqual(ids(legacy, 'products'), ['late', 'unseen']);
  assert.ok(legacy.cursor >= SEQ_START);

  // The old app subtracts 30 000 from whatever cursor it got; backfilled rows
  // stay out of reach of that overlap.
  const again = serverPull(server, 's1', legacy.cursor - 30_000);
  assert.ok(!ids(again, 'products').includes('unseen'));
  assert.ok(!ids(again, 'products').includes('seen'));
});

test('migration 0001 backfills every synced table and matches schema.sql', async () => {
  const old = await makeDb(); // same tables as a pre-seq D1
  put(old, 'stores', store('s1', 'Shop', 1));
  put(old, 'products', product('p1', 's1', 'P', 1, 1));
  old.exec(workerFile('migrations/0001_server_seq.sql'));
  assert.equal((old.prepare(`SELECT server_seq FROM products WHERE id='p1'`).get() as any).server_seq, SEQ_BACKFILL);
  assert.equal((old.prepare(`SELECT n FROM sync_seq`).get() as any).n, SEQ_START);

  const fresh = makeServer();
  assert.equal((fresh.prepare(`SELECT n FROM sync_seq`).get() as any).n, SEQ_START);
  const seqCol = (db: DatabaseSync, t: string) =>
    (db.prepare(`SELECT name, "notnull", dflt_value FROM pragma_table_info('${t}') WHERE name = 'server_seq'`).get() as any);
  for (const t of SYNC_TABLES) {
    const fromMigration = seqCol(old, t.name), fromSchema = seqCol(fresh, t.name);
    assert.ok(fromSchema, `schema.sql: ${t.name}.server_seq missing`);
    assert.deepEqual({ ...fromMigration }, { ...fromSchema }, t.name);
    assert.equal(Number(fromSchema.dflt_value), SEQ_BACKFILL);
  }
});
