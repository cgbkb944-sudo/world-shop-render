-- Applied to world-shop-db-migration on 2026-12-05.
-- Short-lived, one-time tokens for website-to-Telegram bot linking.
CREATE TABLE IF NOT EXISTS telegram_bot_link_tokens (
  token_hash TEXT PRIMARY KEY,
  telegram_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (telegram_id) REFERENCES users(telegram_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS telegram_bot_link_tokens_user_idx
  ON telegram_bot_link_tokens(telegram_id, expires_at);
