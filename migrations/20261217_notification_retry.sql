-- Additive retry markers for seller and support notifications.
-- Existing records are marked as already handled to avoid replaying old notifications.
ALTER TABLE support_tickets ADD COLUMN owner_notified_at TEXT;
ALTER TABLE seller_applications ADD COLUMN owner_notified_at TEXT;
UPDATE support_tickets SET owner_notified_at=created_at WHERE owner_notified_at IS NULL;
UPDATE seller_applications SET owner_notified_at=created_at WHERE owner_notified_at IS NULL;
