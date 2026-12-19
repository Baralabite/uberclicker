CREATE TABLE integration_keys (
  room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
  id TEXT NOT NULL UNIQUE,
  digest TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE integration_log (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  source TEXT NOT NULL,
  operation TEXT NOT NULL,
  status INTEGER NOT NULL,
  outcome TEXT NOT NULL
);
CREATE INDEX integration_history ON integration_log(user_id, id DESC);
CREATE TRIGGER trim_integration_history AFTER INSERT ON integration_log
BEGIN
  DELETE FROM integration_log WHERE user_id = NEW.user_id AND id <= (
    SELECT id FROM integration_log WHERE user_id = NEW.user_id ORDER BY id DESC LIMIT 1 OFFSET 100
  );
END;
