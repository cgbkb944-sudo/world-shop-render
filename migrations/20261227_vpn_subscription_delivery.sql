CREATE TABLE IF NOT EXISTS vpn_subscription_deliveries (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  region TEXT NOT NULL CHECK (region IN ('es','de')),
  term_code TEXT NOT NULL CHECK (term_code IN ('1d','1w','1m','2m','3m','4m','5m','6m')),
  amount_rub INTEGER NOT NULL CHECK (amount_rub > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','failed','delivered')),
  subscription_url TEXT,
  expires_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_vpn_subscription_deliveries_retry
  ON vpn_subscription_deliveries(status, updated_at);
