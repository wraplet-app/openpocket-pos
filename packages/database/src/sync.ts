/**
 * Sync metadata + portable SQL, shared by the mobile app (expo-sqlite) and the
 * Cloudflare Worker (D1). Both speak SQLite with `?` placeholders, so the same
 * strings run on either side.
 *
 * Two row kinds:
 *  - 'mutable'  rows carry updated_at + version → last-writer-wins on upsert.
 *  - 'append'   rows (events/ledger lines) are immutable → insert-if-absent by id.
 *
 * Every read is scoped to one store: directly by store_id, by id for the
 * stores row itself, or via the parent for child tables that have no store_id
 * column. A device may hold several shops but syncs only the one its token is
 * bound to.
 *
 * Pull cursor: the server stamps every row it writes with `server_seq`, a
 * global counter bumped once per write transaction (see `sync_seq` in the
 * Worker's schema.sql). Device clocks can't lose rows that way: a phone that
 * was offline for an hour still gets a fresh, higher seq when it finally pushes.
 * Seqs live far above any ms timestamp (SEQ_FLOOR), so the one `since` number
 * tells an old app's timestamp cursor from a seq cursor.
 */

export type SyncMode = 'mutable' | 'append';

export type StoreScope =
  | { kind: 'self' }                                  // the stores row: id = storeId
  | { kind: 'column' }                                // has its own store_id column
  | { kind: 'parent'; table: string; fk: string };    // scope through a parent row

export interface SyncTable {
  name: string;
  mode: SyncMode;
  timeColumn: 'updated_at' | 'created_at';
  columns: string[];
  scope: StoreScope;
}

// Ordered parents-before-children so a straight replay satisfies foreign keys.
export const SYNC_TABLES: readonly SyncTable[] = [
  {
    name: 'stores', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'self' },
    columns: ['id', 'name', 'currency_code', 'currency_locale', 'currency_decimals', 'address', 'phone', 'email', 'website', 'tax_id', 'tagline', 'receipt_footer', 'receipt_terms', 'receipt_accent', 'receipt_paper', 'receipt_show_logo', 'receipt_show_contact', 'receipt_show_staff', 'created_at', 'updated_at', 'device_id', 'version'],
  },
  {
    name: 'categories', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'name', 'sort_order', 'created_at', 'updated_at', 'device_id', 'version'],
  },
  {
    name: 'suppliers', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'name', 'phone', 'email', 'address', 'notes', 'created_at', 'updated_at', 'deleted_at', 'device_id', 'version'],
  },
  {
    name: 'staff', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'name', 'role', 'pin_salt', 'pin_hash', 'active', 'created_at', 'updated_at', 'deleted_at', 'device_id', 'version'],
  },
  {
    name: 'customers', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'name', 'phone', 'email', 'address', 'notes', 'created_at', 'updated_at', 'deleted_at', 'device_id', 'version'],
  },
  {
    name: 'products', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'category_id', 'name', 'sku', 'barcode', 'cost_price', 'selling_price', 'unit', 'track_inventory', 'low_stock_threshold', 'tax_bps', 'image_uri', 'active', 'created_at', 'updated_at', 'deleted_at', 'device_id', 'version'],
  },
  {
    name: 'sales', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'invoice_no', 'customer_id', 'cashier_id', 'staff_id', 'status', 'subtotal', 'discount_total', 'tax_total', 'grand_total', 'note', 'sold_at', 'created_at', 'updated_at', 'device_id', 'version'],
  },
  {
    name: 'sale_items', mode: 'append', timeColumn: 'created_at', scope: { kind: 'parent', table: 'sales', fk: 'sale_id' },
    columns: ['id', 'sale_id', 'product_id', 'product_name_snapshot', 'sku_snapshot', 'unit_cost', 'unit_price', 'quantity', 'discount', 'tax', 'line_total', 'created_at', 'device_id'],
  },
  {
    name: 'payments', mode: 'append', timeColumn: 'created_at', scope: { kind: 'parent', table: 'sales', fk: 'sale_id' },
    columns: ['id', 'sale_id', 'type', 'display_name', 'amount', 'created_at', 'device_id'],
  },
  {
    name: 'stock_movements', mode: 'append', timeColumn: 'created_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'product_id', 'type', 'quantity_delta', 'reference_type', 'reference_id', 'note', 'created_at', 'device_id'],
  },
  {
    name: 'customer_ledger', mode: 'append', timeColumn: 'created_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'customer_id', 'type', 'amount', 'reference_type', 'reference_id', 'note', 'created_at', 'device_id'],
  },
  {
    name: 'returns', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'sale_id', 'customer_id', 'refund_method', 'subtotal', 'tax_total', 'grand_total', 'reason', 'created_at', 'updated_at', 'device_id', 'version'],
  },
  {
    name: 'return_items', mode: 'append', timeColumn: 'created_at', scope: { kind: 'parent', table: 'returns', fk: 'return_id' },
    columns: ['id', 'return_id', 'sale_item_id', 'product_id', 'product_name_snapshot', 'unit_cost', 'unit_price', 'quantity', 'tax', 'line_total', 'created_at', 'device_id'],
  },
  {
    name: 'purchases', mode: 'mutable', timeColumn: 'updated_at', scope: { kind: 'column' },
    columns: ['id', 'store_id', 'supplier_id', 'reference_no', 'total', 'note', 'status', 'purchased_at', 'created_at', 'updated_at', 'device_id', 'version'],
  },
  {
    name: 'purchase_items', mode: 'append', timeColumn: 'created_at', scope: { kind: 'parent', table: 'purchases', fk: 'purchase_id' },
    columns: ['id', 'purchase_id', 'product_id', 'product_name_snapshot', 'unit_cost', 'quantity', 'line_total', 'created_at', 'device_id'],
  },
];

const q = (id: string) => `"${id}"`;

/** server_seq of rows written before the seq cursor existed (the column default). 2^51. */
export const SEQ_BACKFILL = 2 ** 51;
/**
 * The counter's start value: every row written through the seq-aware Worker
 * has a seq above it. The 2^16 gap over SEQ_BACKFILL is wider than the 30 000
 * an old app subtracts from its cursor, so its overlap never re-reaches
 * backfilled rows.
 */
export const SEQ_START = SEQ_BACKFILL + 2 ** 16;
/** A pull cursor at or above this is a server_seq; below it, an ms timestamp (old apps). 2^50 ≈ year 37,600. */
export const SEQ_FLOOR = 2 ** 50;
export const isSeqCursor = (cursor: number) => cursor >= SEQ_FLOOR;
/** Server: run first in every write batch, so all rows of that batch share a fresh seq. */
export const BUMP_SEQ_SQL = 'UPDATE "sync_seq" SET "n" = "n" + 1';
const SEQ_NOW = '(SELECT "n" FROM "sync_seq")';

/**
 * Upsert one row. Mutable tables overwrite only when the incoming row is newer
 * (updated_at, then version) — otherwise the existing row wins. Append tables
 * never overwrite (immutable), so a replayed event is a no-op.
 */
export function upsertSql(t: SyncTable, server = false): string {
  // On the server every written row also takes the batch's server_seq.
  const cols = t.columns.map(q).join(', ') + (server ? ', "server_seq"' : '');
  const ph = t.columns.map(() => '?').join(', ') + (server ? `, ${SEQ_NOW}` : '');
  if (t.mode === 'append') {
    return `INSERT INTO ${q(t.name)} (${cols}) VALUES (${ph}) ON CONFLICT(id) DO NOTHING`;
  }
  const setCols = [...t.columns.filter((c) => c !== 'id'), ...(server ? ['server_seq'] : [])]
    .map((c) => `${q(c)}=excluded.${q(c)}`).join(', ');
  // A row may only be overwritten by a row of the same store, so a pushed id
  // can never move another store's row into the pusher's store.
  const sameStore = t.scope.kind === 'column' ? ` AND excluded."store_id" = ${q(t.name)}."store_id"` : '';
  return `INSERT INTO ${q(t.name)} (${cols}) VALUES (${ph}) ON CONFLICT(id) DO UPDATE SET ${setCols} ` +
    `WHERE (excluded."updated_at" > ${q(t.name)}."updated_at" ` +
    `OR (excluded."updated_at" = ${q(t.name)}."updated_at" AND excluded."version" > ${q(t.name)}."version"))${sameStore}`;
}

/**
 * Server-side insert for child tables (scope 'parent'): the row is written only
 * if its parent already belongs to the pushing store. Params: rowValues(t, row)
 * followed by [parentId, storeId].
 */
export function guardedChildInsertSql(t: SyncTable): string {
  if (t.scope.kind !== 'parent') throw new Error(`${t.name} is not a child table`);
  const p = t.scope;
  const cols = t.columns.map(q).join(', ');
  const ph = t.columns.map(() => '?').join(', ');
  return `INSERT INTO ${q(t.name)} (${cols}, "server_seq") SELECT ${ph}, ${SEQ_NOW} ` +
    `WHERE EXISTS (SELECT 1 FROM ${q(p.table)} WHERE "id" = ? AND "store_id" = ?) ON CONFLICT(id) DO NOTHING`;
}

/** Column values in declared order, for binding to upsertSql. */
export function rowValues(t: SyncTable, row: Record<string, unknown>): unknown[] {
  return t.columns.map((c) => (row[c] === undefined ? null : row[c]));
}

/** One store's rows matching `where` (which binds the cursor), oldest first by `order`. Params: [storeId, cursor]. */
function storeRowsSql(t: SyncTable, where: string, order: string): string {
  const tail = `AND ${where} ORDER BY ${order} ASC`;
  if (t.scope.kind === 'self') return `SELECT * FROM ${q(t.name)} WHERE ${q(t.name)}."id" = ? ${tail}`;
  if (t.scope.kind === 'column') return `SELECT * FROM ${q(t.name)} WHERE ${q(t.name)}."store_id" = ? ${tail}`;
  const p = t.scope;
  return `SELECT ${q(t.name)}.* FROM ${q(t.name)} JOIN ${q(p.table)} ON ${q(p.table)}."id" = ${q(t.name)}.${q(p.fk)} ` +
    `WHERE ${q(p.table)}."store_id" = ? ${tail}`;
}

/** App PUSH: one store's local rows changed since a time cursor. Params: [storeId, since]. */
export function changedSinceSql(t: SyncTable): string {
  const time = `${q(t.name)}.${q(t.timeColumn)}`;
  return storeRowsSql(t, `${time} > ?`, time);
}

/**
 * Server PULL: one store's rows past a cursor. Params: [storeId, since].
 * Pages on server_seq. With `legacyTime` (a timestamp cursor from an old app,
 * or 0 for a first pull) it matches on the device time column instead, plus
 * every row written since the seq switch; the Worker then hands back a cursor of
 * at least SEQ_START, so that from then on the device pages on seq.
 */
export function pullSql(t: SyncTable, legacyTime = false): string {
  const seq = `${q(t.name)}."server_seq"`;
  if (!legacyTime) return storeRowsSql(t, `${seq} > ?`, seq);
  const time = `${q(t.name)}.${q(t.timeColumn)}`;
  return storeRowsSql(t, `(${time} > ? OR ${seq} > ${SEQ_START})`, seq);
}

/** Delete one store's rows from a synced table (app restore). Params: [storeId]. */
export function deleteStoreRowsSql(t: SyncTable): string {
  if (t.scope.kind === 'self') return `DELETE FROM ${q(t.name)} WHERE "id" = ?`;
  if (t.scope.kind === 'column') return `DELETE FROM ${q(t.name)} WHERE "store_id" = ?`;
  const p = t.scope;
  return `DELETE FROM ${q(t.name)} WHERE ${q(p.fk)} IN (SELECT "id" FROM ${q(p.table)} WHERE "store_id" = ?)`;
}

/** The store_id a pushed row belongs to, for server-side ownership checks. */
export function rowStoreId(t: SyncTable, row: Record<string, unknown>): string | null {
  if (t.scope.kind === 'self') return (row['id'] as string) ?? null;
  if (t.scope.kind === 'column') return (row['store_id'] as string) ?? null;
  return null; // child tables inherit their parent's store; trusted by id
}
