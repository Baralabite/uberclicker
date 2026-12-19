CREATE TABLE clicker_pauses (
  clicker_id TEXT NOT NULL REFERENCES clickers(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  PRIMARY KEY (clicker_id, user_id)
);
