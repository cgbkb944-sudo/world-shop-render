-- Additive migration: preserves all existing users, products, balances and orders.
CREATE TABLE IF NOT EXISTS digital_code_inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  code_ciphertext TEXT NOT NULL,
  code_iv TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'sold')),
  order_id INTEGER UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sold_at TEXT,
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

CREATE INDEX IF NOT EXISTS digital_code_inventory_stock_idx
  ON digital_code_inventory(product_id, status, id);

CREATE INDEX IF NOT EXISTS digital_code_inventory_order_idx
  ON digital_code_inventory(order_id);
