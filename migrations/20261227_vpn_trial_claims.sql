CREATE TABLE IF NOT EXISTS vpn_trial_claims (
  telegram_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL,
  order_id INTEGER UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
