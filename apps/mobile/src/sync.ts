/**
 * Cloud sync client. The local SQLite DB stays the source of truth; sync is a
 * background reconcile against the OpenPocket Cloudflare Worker (+ D1).
 *
 *  - PUSH: send local rows changed since the last push cursor.
 *  - PULL: fetch this store's rows changed since the last pull cursor and upsert
 *    them locally (last-writer-wins for mutable rows, insert-if-absent for
 *    append rows — the same SQL the server uses).
 *
 * The push cursor is a local row timestamp with a safety overlap (it only
 * reads this phone's own DB). The pull cursor is the server's write sequence
 * (server_seq), so rows pushed late by a phone that was offline are never
 * skipped; a cursor saved by an older app version is an ms timestamp and still
 * gets the overlap until the server hands back a seq.
 *
 * A device may hold several shops but syncs only the one its token is bound to
 * (sync_state.store_id): push and restore never touch the other shops.
 */
import {
  SYNC_TABLES, upsertSql, rowValues, changedSinceSql, deleteStoreRowsSql, isSeqCursor,
} from '@openpocket/database';
import * as Crypto from 'expo-crypto';
import { getDb } from './db';
import { getStore, setCurrentStore } from './repos';

const OVERLAP_MS = 30_000;

/**
 * The hosted sync backend. After you deploy the Worker (see
 * apps/sync-worker/DEPLOY.md), paste its URL here — e.g.
 * 'https://openpocket-sync.<your-subdomain>.workers.dev' — and users get
 * one-tap cloud backup with no URL or token to type. Empty string keeps only
 * the manual / self-host flow (enter your own server URL + token).
 */
export const DEFAULT_SYNC_URL = 'https://openpocket-sync.kashif-milo.workers.dev';

/** True when this build ships a hosted backend, so the one-tap flow is offered. */
export function hasHostedSync(): boolean { return DEFAULT_SYNC_URL.trim().length > 0; }

// Crockford-ish base32 with ambiguous characters (0/O, 1/I/L) removed, so a
// shop code is easy to read aloud and type on a second device.
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * A shop's sync secret: shown to the user as a shareable code and sent to the
 * server as the bearer token. Stored without dashes; displayed grouped.
 * 16 chars over a 32-symbol alphabet = 80 bits drawn from a cryptographically
 * secure RNG (expo-crypto). 256 is a multiple of 32, so (byte % 32) is bias-free.
 */
export function newShopCode(): string {
  const bytes = Crypto.getRandomBytes(16);
  let s = '';
  for (let i = 0; i < 16; i++) s += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  return s;
}

/** Strip spaces/dashes and upper-case, so both devices send the same token. */
export function normalizeCode(code: string): string {
  return code.replace(/[^0-9a-zA-Z]/g, '').toUpperCase();
}

/** Group a stored token into XXXX-XXXX… for display. */
export function formatCode(token: string): string {
  return normalizeCode(token).match(/.{1,4}/g)?.join('-') ?? token;
}

export interface SyncState {
  server_url: string | null;
  token: string | null;
  last_pushed_at: number;
  last_pulled_at: number;
  last_synced_at: number | null;
  /** The shop the token is bound to; null until the first sync records it. */
  store_id: string | null;
}

export async function getSyncState(): Promise<SyncState> {
  const row = await getDb().getFirstAsync<SyncState>('SELECT server_url, token, last_pushed_at, last_pulled_at, last_synced_at, store_id FROM sync_state WHERE id = 1');
  return row ?? { server_url: null, token: null, last_pushed_at: 0, last_pulled_at: 0, last_synced_at: null, store_id: null };
}

export function isConfigured(s: SyncState): boolean {
  return !!(s.server_url && s.token);
}

export async function saveSyncConfig(serverUrl: string, token: string): Promise<void> {
  const url = serverUrl.trim().replace(/\/+$/, '');
  await getDb().runAsync('UPDATE sync_state SET server_url = ?, token = ? WHERE id = 1', [url, token.trim()]);
}

/**
 * Stop syncing. The shop code is kept by default so turning backup back on
 * reuses it: the server refuses to link a shop to a second, different code.
 */
export async function disconnectSync(forgetCode = false): Promise<void> {
  await getDb().runAsync(
    `UPDATE sync_state SET server_url = NULL, ${forgetCode ? 'token = NULL, store_id = NULL, ' : ''}last_pushed_at = 0, last_pulled_at = 0, last_synced_at = NULL WHERE id = 1`,
  );
}

async function api(base: string, path: string, token: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  if (!res.ok) throw new Error(body?.error ?? `Sync failed (${res.status})`);
  return body;
}

/** Bind this store to the token on the server (idempotent). */
async function register(base: string, token: string, storeId: string): Promise<void> {
  await api(base, '/sync/register', token, { method: 'POST', body: JSON.stringify({ storeId }) });
}

/** Push the bound store's local rows changed since the cursor (never other shops'). */
async function pushChanges(base: string, token: string, storeId: string, since: number): Promise<number> {
  const db = getDb();
  const tables: Record<string, unknown[]> = {};
  // Never advance the cursor past our own clock: rows pulled from a device whose
  // clock runs ahead would otherwise hide this device's next edits from push.
  const startedAt = Date.now();
  let maxTime = since;
  const from = Math.max(0, since - OVERLAP_MS);
  for (const t of SYNC_TABLES) {
    const rows = await db.getAllAsync<Record<string, unknown>>(changedSinceSql(t), [storeId, from]);
    if (rows.length === 0) continue;
    tables[t.name] = rows;
    for (const r of rows) {
      const ts = Number(r[t.timeColumn]);
      if (Number.isFinite(ts) && ts > maxTime) maxTime = ts;
    }
  }
  if (Object.keys(tables).length === 0) return since;
  await api(base, '/sync/push', token, { method: 'POST', body: JSON.stringify({ tables }) });
  return Math.max(since, Math.min(maxTime, startedAt));
}

/**
 * Apply a server pull payload locally (FK off; parents-before-children order).
 * With `replaceStoreId`, that one store's synced rows are wiped first in the
 * SAME transaction, so a failed pull leaves the device's data untouched
 * instead of empty. Other shops on the device are never touched.
 */
async function applyPull(payload: { tables: Record<string, Record<string, unknown>[]> }, replaceStoreId?: string): Promise<number> {
  const db = getDb();
  let applied = 0;
  await db.execAsync('PRAGMA foreign_keys = OFF;');
  try {
    await db.withTransactionAsync(async () => {
      if (replaceStoreId) {
        for (let i = SYNC_TABLES.length - 1; i >= 0; i--) await db.runAsync(deleteStoreRowsSql(SYNC_TABLES[i]!), [replaceStoreId]);
      }
      for (const t of SYNC_TABLES) {
        const rows = payload.tables[t.name];
        if (!Array.isArray(rows)) continue;
        const sql = upsertSql(t);
        for (const row of rows) {
          await db.runAsync(sql, rowValues(t, row) as (string | number | null)[]);
          applied++;
        }
      }
    });
  } finally {
    await db.execAsync('PRAGMA foreign_keys = ON;');
  }
  return applied;
}

async function pullChanges(base: string, token: string, since: number): Promise<number> {
  // A seq cursor is exact; an old timestamp cursor keeps the clock-skew overlap.
  const from = isSeqCursor(since) ? since : Math.max(0, since - OVERLAP_MS);
  const payload = await api(base, `/sync/pull?since=${from}`, token, { method: 'GET' });
  await applyPull(payload);
  return typeof payload.cursor === 'number' ? payload.cursor : since;
}

export interface SyncResult { pushedCursor: number; pulledCursor: number; at: number }

/**
 * Full reconcile of the shop the token is bound to (whichever shop is open):
 * push then pull. The first sync binds the token to the open shop.
 */
export async function syncNow(): Promise<SyncResult> {
  const state = await getSyncState();
  if (!isConfigured(state)) throw new Error('Cloud sync is not set up yet');
  const storeId = state.store_id ?? (await getStore())?.id;
  if (!storeId) throw new Error('No store to sync');
  const base = state.server_url!;
  const token = state.token!;

  await register(base, token, storeId);
  const pushedCursor = await pushChanges(base, token, storeId, state.last_pushed_at);
  const pulledCursor = await pullChanges(base, token, state.last_pulled_at);
  const at = Date.now();
  await getDb().runAsync(
    'UPDATE sync_state SET last_pushed_at = ?, last_pulled_at = ?, last_synced_at = ?, store_id = ? WHERE id = 1',
    [pushedCursor, pulledCursor, at, storeId],
  );
  return { pushedCursor, pulledCursor, at };
}

/** One-tap: pick/keep this shop's code, point at the hosted backend, and sync. */
export async function turnOnCloudBackup(): Promise<SyncResult> {
  if (!hasHostedSync()) throw new Error('Hosted cloud backup is not set up in this build.');
  const state = await getSyncState();
  const open = await getStore();
  // One sync state per device: the kept code belongs to its own shop.
  // ponytail: one synced shop per device; per-shop sync_state rows if owners need several backed up.
  if (state.token && state.store_id && open && state.store_id !== open.id) {
    throw new Error('Cloud backup on this phone belongs to another of your shops. Switch to that shop to turn it back on.');
  }
  const token = state.token ?? newShopCode();
  await saveSyncConfig(DEFAULT_SYNC_URL, token);
  return syncNow();
}

/** Link this device to an existing shop using its code (replaces this device's copy of that shop). */
export async function linkDeviceByCode(code: string): Promise<number> {
  if (!hasHostedSync()) throw new Error('Hosted cloud backup is not set up in this build.');
  const token = normalizeCode(code);
  if (token.length < 12) throw new Error('That code looks too short — check it and try again.');
  return restoreFromCloud(DEFAULT_SYNC_URL, token);
}

/** This shop's code (formatted for display), or null if backup isn't on yet. */
export async function getShopCode(): Promise<string | null> {
  const s = await getSyncState();
  return s.token ? formatCode(s.token) : null;
}

/** The public "try it" demo store (Maple Street Market) in the hosted backend. */
export const DEMO_SHOP_CODE = 'XRVK2V3VQP7GFS69';

/**
 * Pull the public demo store onto this device as a LOCAL sandbox copy, without
 * connecting sync, so a tester's edits stay local and never touch the shared
 * demo. Returns the number of records pulled.
 */
export async function loadDemoShop(): Promise<number> {
  if (!hasHostedSync()) throw new Error('The demo store needs a configured backend.');
  // Never saved as this device's sync config: the public demo code must not
  // replace (or become) the owner's own shop code.
  const { applied } = await pullStore(DEFAULT_SYNC_URL, DEMO_SHOP_CODE);
  return applied;
}

/**
 * Pull a whole store and replace this device's copy of it (other shops stay),
 * then make it the open shop.
 */
async function pullStore(base: string, token: string) {
  // Verify the token resolves to a store before wiping anything.
  const payload = await api(base, '/sync/pull?since=0', token, { method: 'GET' });
  const storeId = payload?.tables?.stores?.[0]?.id as string | undefined;
  if (!storeId) throw new Error('That shop has no data in the cloud yet.');
  const applied = await applyPull(payload, storeId);
  await setCurrentStore(storeId);
  const cursor = typeof payload.cursor === 'number' ? payload.cursor : 0;
  return { applied, storeId, cursor };
}

/**
 * Adopt a store from the cloud onto this device: replace this device's copy of
 * the token's store with the cloud's, and make it the synced shop. Other shops
 * on the phone are kept (they stop syncing if one was). Destructive for that
 * store — the UI confirms first. Caller reloads the session afterward.
 */
export async function restoreFromCloud(serverUrl: string, token: string): Promise<number> {
  const base = serverUrl.trim().replace(/\/+$/, '');
  const tk = token.trim();
  const { applied, storeId, cursor } = await pullStore(base, tk);
  await saveSyncConfig(base, tk);
  // Everything local for this shop now came from the server, so only edits
  // from here on need pushing (the old push cursor was another shop's).
  const now = Date.now();
  await getDb().runAsync(
    'UPDATE sync_state SET store_id = ?, last_pushed_at = ?, last_pulled_at = ?, last_synced_at = ? WHERE id = 1',
    [storeId, now, cursor, now],
  );
  return applied;
}
