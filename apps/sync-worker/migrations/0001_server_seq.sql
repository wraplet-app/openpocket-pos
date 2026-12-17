-- 0001: server-assigned pull cursor (server_seq). Run ONCE on a D1 database
-- created from a schema.sql older than this file; a database created from the
-- current schema.sql already has it. Run it BEFORE deploying the Worker that
-- writes server_seq (see DEPLOY.md).
--
-- Backfill: ADD COLUMN ... DEFAULT stamps every existing row with 2^51
-- (SEQ_BACKFILL). New writes get seqs above 2^51 + 2^16 (SEQ_START). An app's
-- next pull still sends its ms-timestamp cursor; the Worker answers it by row
-- time plus every row written since the switch, and hands back a seq cursor.

CREATE TABLE IF NOT EXISTS sync_seq (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  n  INTEGER NOT NULL
);
INSERT OR IGNORE INTO sync_seq (id, n) VALUES (1, 2251799813750784);

ALTER TABLE stores ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE categories ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE suppliers ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE staff ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE customers ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE products ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE sales ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE sale_items ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE payments ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE stock_movements ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE customer_ledger ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE returns ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE return_items ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE purchases ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;
ALTER TABLE purchase_items ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 2251799813685248;

CREATE INDEX IF NOT EXISTS idx_categories_seq ON categories(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_suppliers_seq ON suppliers(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_staff_seq ON staff(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_customers_seq ON customers(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_products_seq ON products(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_sales_seq ON sales(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_sale_items_seq ON sale_items(server_seq);
CREATE INDEX IF NOT EXISTS idx_payments_seq ON payments(server_seq);
CREATE INDEX IF NOT EXISTS idx_stock_movements_seq ON stock_movements(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_customer_ledger_seq ON customer_ledger(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_returns_seq ON returns(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_return_items_seq ON return_items(server_seq);
CREATE INDEX IF NOT EXISTS idx_purchases_seq ON purchases(store_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_purchase_items_seq ON purchase_items(server_seq);
