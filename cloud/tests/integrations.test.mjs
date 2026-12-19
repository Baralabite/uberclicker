import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

test("integration history retains the latest 100 requests separately per account", () => {
  const db = new DatabaseSync(":memory:");
  try {
    for (const file of readdirSync("migrations").sort()) db.exec(readFileSync("migrations/" + file, "utf8"));
    const record = db.prepare(`INSERT INTO integration_log(user_id, room_id, at, source, operation, status, outcome)
      VALUES (?, ?, ?, 'API', 'Channel status', 200, 'ok')`);
    for (const id of ["owner", "other"]) {
      db.prepare("INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES (?, ?, ?, 0, 0)").run(id, id, id + "@example.com");
      db.prepare("INSERT INTO rooms (id, user_id, name, created_at) VALUES (?, ?, ?, 0)").run(id, id, id);
      record.run(id, id, 0);
    }
    for (let i = 1; i <= 105; ++i) record.run("owner", "owner", i);
    const times = id => db.prepare("SELECT at FROM integration_log WHERE user_id = ? ORDER BY id").all(id).map(r => r.at);
    assert.deepEqual(times("owner"), Array.from({ length: 100 }, (_, i) => i + 6));
    assert.deepEqual(times("other"), [0]);
  } finally { db.close(); }
});
