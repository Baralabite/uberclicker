import { hash, hex, json } from "./accounts";
import type { Env } from "./index";

export async function integrationAccount(request: Request, env: Env, user: string) {
  const path = new URL(request.url).pathname;
  if (path === "/api/integrations" && request.method === "GET") {
    const [channels, log] = await env.DB.batch([
      env.DB.prepare(`SELECT a.id, a.name, a.pro_until > ? AS active, k.id AS keyId, k.created_at AS createdAt
        FROM channel_access a LEFT JOIN integration_keys k ON k.room_id = a.id
        WHERE a.user_id = ? ORDER BY a.created_at, a.id`).bind(Date.now(), user),
      env.DB.prepare(`SELECT l.at, l.source, l.operation, l.status, l.outcome, r.name AS channel
        FROM integration_log l JOIN rooms r ON r.id = l.room_id WHERE l.user_id = ? ORDER BY l.id DESC LIMIT 100`).bind(user),
    ]);
    return json({ channels: channels.results, log: log.results });
  }

  if (request.method !== "POST" || !["/api/integrations/create", "/api/integrations/revoke"].includes(path)) {
    return json({ error: "Not found" }, 404);
  }
  const data = await request.json<{ room?: string; keyId?: string }>().catch(() => null);
  if (typeof data?.room !== "string" || !/^[a-f0-9]{32}$/.test(data.room)) return json({ error: "Invalid channel" }, 400);
  if (path === "/api/integrations/revoke") {
    if (typeof data.keyId !== "string") return json({ error: "Invalid key" }, 400);
    const removed = await env.DB.prepare(`DELETE FROM integration_keys WHERE room_id = ? AND id = ?
      AND room_id IN (SELECT id FROM rooms WHERE user_id = ?)`).bind(data.room, data.keyId, user).run();
    return removed.meta.changes ? json({ ok: true }) : json({ error: "Key no longer available" }, 404);
  }

  const secret = "clikka_" + hex(32), keyId = hex(16), createdAt = Date.now();
  const result = await env.DB.prepare(`INSERT INTO integration_keys(room_id, id, digest, created_at)
    SELECT id, ?, ?, ? FROM channel_access WHERE user_id = ? AND id = ? AND pro_until > ?
    ON CONFLICT(room_id) DO NOTHING`).bind(keyId, await hash(secret), createdAt, user, data.room, createdAt).run();
  if (!result.meta.changes) return json({ error: "Select an active channel without an existing key." }, 409);
  return json({ secret, keyId, createdAt }, 201);
}
