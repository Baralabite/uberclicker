-- Existing subscriptions and legacy trials have already consumed the account trial.
INSERT INTO billing (user_id, trial_used)
SELECT user_id, 1 FROM (
  SELECT user_id FROM channel_capacity
  UNION SELECT user_id FROM rooms WHERE trial_used = 1 OR status IN ('active', 'trialing', 'past_due', 'canceled', 'unpaid', 'paused')
  UNION SELECT user_id FROM billing WHERE status IN ('active', 'trialing', 'past_due', 'canceled', 'unpaid', 'paused')
)
WHERE true
ON CONFLICT(user_id) DO UPDATE SET trial_used = 1;

-- One trial slot expires exactly 30 days after signup. Paid slots replace it.
CREATE VIEW account_trial AS
SELECT u.id AS user_id, u.createdAt + 30 * 86400000 AS until_ms FROM user u
WHERE NOT EXISTS (SELECT 1 FROM billing b WHERE b.user_id = u.id AND b.trial_used = 1)
  AND NOT EXISTS (SELECT 1 FROM channel_capacity c WHERE c.user_id = u.id);

CREATE VIEW effective_channel_capacity AS
SELECT user_id, until_ms, quantity, 0 AS is_trial FROM channel_capacity
UNION ALL
SELECT user_id, until_ms, 1, 1 FROM account_trial;

DROP VIEW channel_access;
CREATE VIEW channel_access AS
SELECT r.id, r.name, r.user_id, r.created_at,
  COALESCE((SELECT MAX(c.until_ms) FROM channel_capacity c
    WHERE c.user_id = r.user_id
      AND (SELECT SUM(s.quantity) FROM channel_capacity s
           WHERE s.user_id = r.user_id AND s.until_ms >= c.until_ms) >
          (SELECT COUNT(*) FROM rooms older WHERE older.user_id = r.user_id AND older.revoked = 0
           AND (older.created_at, older.id) < (r.created_at, r.id))),
    (SELECT t.until_ms FROM account_trial t WHERE t.user_id = r.user_id
      AND NOT EXISTS (SELECT 1 FROM rooms older WHERE older.user_id = r.user_id AND older.revoked = 0
        AND (older.created_at, older.id) < (r.created_at, r.id))), 0) AS pro_until
FROM rooms r WHERE r.revoked = 0;
