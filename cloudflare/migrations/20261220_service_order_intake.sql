-- WORLD TG SHOP: buyer intake details for service_task orders.
-- Stores only user-entered public account identifiers and task notes.
CREATE TABLE IF NOT EXISTS service_order_intake (
  order_id INTEGER PRIMARY KEY REFERENCES service_order_escrow(order_id) ON DELETE CASCADE,
  buyer_id INTEGER NOT NULL,
  seller_id INTEGER NOT NULL,
  details TEXT NOT NULL,
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_service_order_intake_seller
  ON service_order_intake(seller_id, submitted_at);
CREATE TABLE IF NOT EXISTS service_order_intake_drafts (
  telegram_id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES service_order_escrow(order_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_service_order_intake_drafts_order
  ON service_order_intake_drafts(order_id);
