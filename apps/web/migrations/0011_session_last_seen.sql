-- KRONO-78: session activity tracking for the remembered-session idle window.
-- last_seen_at is stamped at issuance on every session insert and refreshed
-- (throttled, over 24h) by authenticate(). A session idle for more than 14
-- days is rejected. NULL only on rows created before this migration. Those
-- are treated as seen-now and stamped on first touch.
ALTER TABLE Sessions ADD COLUMN last_seen_at INTEGER;
