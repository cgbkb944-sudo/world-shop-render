-- WORLD TG SHOP staff registration (additive; does not alter shop data)
CREATE TABLE IF NOT EXISTS staff_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  telegram_username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('seller','support','admin')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','rejected')),
  activation_key_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_at TEXT,
  approved_by INTEGER,
  rejected_at TEXT
);
CREATE TABLE IF NOT EXISTS staff_registration_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_account_id INTEGER NOT NULL REFERENCES staff_accounts(id) ON DELETE CASCADE,
  activation_key_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('seller','support','admin')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at TEXT,
  decided_by INTEGER,
  owner_notified_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_registration_pending_key
  ON staff_registration_requests(activation_key_hash) WHERE status='pending';
CREATE INDEX IF NOT EXISTS idx_staff_registration_status_created
  ON staff_registration_requests(status, created_at);
CREATE TABLE IF NOT EXISTS staff_sessions (
  session_hash TEXT PRIMARY KEY,
  staff_account_id INTEGER NOT NULL REFERENCES staff_accounts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_expiry ON staff_sessions(expires_at);
