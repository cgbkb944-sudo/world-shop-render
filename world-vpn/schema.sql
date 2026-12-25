CREATE TABLE IF NOT EXISTS vpn_clients (
  telegram_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL UNIQUE,
  subscription_url TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vpn_orders (
  order_id TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL,
  term_code TEXT NOT NULL,
  amount_rub INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','completed','failed')),
  target_expires_at INTEGER NOT NULL,
  result_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_vpn_orders_telegram_id ON vpn_orders(telegram_id);
CREATE INDEX IF NOT EXISTS idx_vpn_clients_expires_at ON vpn_clients(expires_at);
