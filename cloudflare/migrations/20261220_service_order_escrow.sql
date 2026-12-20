-- WORLD TG SHOP: escrow and dispute workflow for service_task products.
-- Additive migration. Existing orders, balances, products and payments are preserved.
CREATE TABLE IF NOT EXISTS service_order_escrow (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK (amount > 0),
  commission REAL NOT NULL DEFAULT 0 CHECK (commission >= 0),
  seller_amount REAL NOT NULL CHECK (seller_amount >= 0),
  state TEXT NOT NULL DEFAULT 'awaiting_seller'
    CHECK (state IN ('awaiting_seller','awaiting_buyer','disputed','released','refunded')),
  seller_proof_file_id TEXT,
  seller_proof_caption TEXT,
  dispute_reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at TEXT,
  decided_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_service_order_escrow_state
  ON service_order_escrow(state, updated_at);
CREATE TABLE IF NOT EXISTS service_order_drafts (
  telegram_id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES service_order_escrow(order_id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('seller_proof','buyer_dispute')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_service_order_drafts_order
  ON service_order_drafts(order_id);
