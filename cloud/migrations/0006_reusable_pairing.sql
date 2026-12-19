ALTER TABLE clickers ADD COLUMN pairing_nonce TEXT;

CREATE TABLE clicker_subscribers (
  clicker_id TEXT NOT NULL REFERENCES clickers(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  PRIMARY KEY (clicker_id, user_id)
);
CREATE INDEX clicker_subscribers_user ON clicker_subscribers(user_id);

CREATE VIEW clicker_access AS
  SELECT id AS clicker_id, user_id FROM clickers WHERE revoked = 0 AND user_id IS NOT NULL
  UNION
  SELECT s.clicker_id, s.user_id FROM clicker_subscribers s JOIN clickers c ON c.id = s.clicker_id WHERE c.revoked = 0;

CREATE TRIGGER clicker_channel_limit BEFORE INSERT ON clicker_routes
WHEN (SELECT COUNT(*) FROM clicker_routes r JOIN rooms ON rooms.id = r.room_id WHERE r.clicker_id = NEW.clicker_id AND rooms.revoked = 0) >= 20
BEGIN
  SELECT RAISE(ABORT, 'clicker_channel_limit');
END;
