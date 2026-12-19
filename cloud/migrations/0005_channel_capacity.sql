-- Pool paid channel quantities by account and expiry, including legacy room subscriptions.
CREATE TABLE channel_capacity (
  user_id TEXT NOT NULL REFERENCES user(id),
  until_ms INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (user_id, until_ms)
);
INSERT INTO channel_capacity
  SELECT user_id, pro_until, COUNT(*) FROM rooms
  WHERE status IN ('active', 'trialing') AND pro_until > 0
  GROUP BY user_id, pro_until;
INSERT INTO channel_capacity
  SELECT user_id, pro_until, 1 FROM billing b
  WHERE status IN ('active', 'trialing') AND pro_until > 0
    AND NOT EXISTS (SELECT 1 FROM rooms r WHERE r.user_id = b.user_id AND r.subscription_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM channel_capacity c WHERE c.user_id = b.user_id);
UPDATE billing SET trial_used = 1 WHERE EXISTS (
  SELECT 1 FROM rooms WHERE rooms.user_id = billing.user_id AND trial_used = 1
);

-- The oldest unrevoked channels use the longest-lived slots first.
CREATE INDEX rooms_by_age ON rooms(user_id, revoked, created_at, id);
CREATE VIEW channel_access AS
SELECT r.id, r.name, r.user_id, r.created_at,
  COALESCE((SELECT MAX(c.until_ms) FROM channel_capacity c
    WHERE c.user_id = r.user_id
      AND (SELECT SUM(s.quantity) FROM channel_capacity s
           WHERE s.user_id = r.user_id AND s.until_ms >= c.until_ms) >
          (SELECT COUNT(*) FROM rooms older WHERE older.user_id = r.user_id AND older.revoked = 0
           AND (older.created_at, older.id) < (r.created_at, r.id))), 0) AS pro_until
FROM rooms r WHERE r.revoked = 0;
