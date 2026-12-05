-- One-time website login confirmation via the official Telegram bot.
CREATE TABLE IF NOT EXISTS web_login_tokens (
  token_hash TEXT PRIMARY KEY,
  telegram_id INTEGER,
  expires_at TEXT NOT NULL,
  confirmed_at TEXT,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS web_login_tokens_expiry_idx
  ON web_login_tokens(expires_at);
