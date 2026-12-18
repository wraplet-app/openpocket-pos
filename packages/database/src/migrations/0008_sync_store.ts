import type { Migration } from '../runner.ts';

/**
 * V0.8 — the shop this device's sync token is bound to. A device can hold
 * several shops (0007) but one sync_state, so push and restore are scoped to
 * this store instead of every shop on the phone. NULL until the next
 * successful sync records it (the server knows the binding; a guess here could
 * be wrong on a multi-shop phone).
 */
const sql = /* sql */ `
ALTER TABLE sync_state ADD COLUMN store_id TEXT;
`;

export const migration: Migration = { id: '0008_sync_store', sql };
