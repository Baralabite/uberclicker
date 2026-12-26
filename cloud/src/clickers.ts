import { deviceIdentity, validTransmitterId, validTransmitterName, type DeviceIdentity } from "../../contracts/device-identity";
import { redeemClickerInvite } from "./clicker-invites";
import { DurableObject } from "cloudflare:workers";
import { senderRegion, reportActivity, validRegion } from "./activity";
import type { Env } from "./index";
import { hash, hex, json } from "./accounts";
import { cueProtocolHeaders, validIdempotencyKey } from "./cue-protocol";

type Clicker = { id: string; token_hash: string; name: string; transmitter_id: string | null; user_id: string | null; pairing_hash: string | null; pairing_nonce: string | null; pairing_expires: number; revoked: number };
type Member = { session: string; seq: number; window: number; count: number; pending: string[]; lastSeen?: number; persistedAt?: number; replaced?: boolean; identity?: DeviceIdentity };
const validId = /^[a-f0-9]{32}$/, validToken = /^[a-f0-9]{64}$/;
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export async function pairing(env: Env, id: string): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const code = Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
  await env.DB.prepare("UPDATE clickers SET pairing_hash = ?, pairing_expires = ? WHERE id = ? AND user_id IS NULL AND pairing_nonce IS NULL AND revoked = 0")
    .bind(await hash(code), Date.now() + 600000, id).run();
  return code;
}

async function codeForNonce(env: Env, id: string, nonce: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.BETTER_AUTH_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`clicker-pairing-v1:${id}:${nonce}`)));
  return Array.from(bytes.slice(0, 8), b => alphabet[b % alphabet.length]).join("");
}

async function reusableCode(env: Env, id: string, roll: boolean): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const clicker = await env.DB.prepare("SELECT pairing_nonce, pairing_hash FROM clickers WHERE id = ? AND revoked = 0").bind(id).first<Pick<Clicker, "pairing_nonce" | "pairing_hash">>();
    if (!clicker) throw Error("Clicker unavailable");
    if (clicker.pairing_nonce && !roll) {
      const code = await codeForNonce(env, id, clicker.pairing_nonce);
      if (await hash(code) === clicker.pairing_hash) return code;
    }
    const nonce = hex(16), code = await codeForNonce(env, id, nonce), digest = await hash(code);
    if (digest === clicker.pairing_hash) continue;
    const changed = await env.DB.prepare("UPDATE OR IGNORE clickers SET pairing_nonce = ?, pairing_hash = ?, pairing_expires = 0 WHERE id = ? AND revoked = 0 AND pairing_nonce IS ? AND pairing_hash IS ?")
      .bind(nonce, digest, id, clicker.pairing_nonce, clicker.pairing_hash).run();
    if (changed.meta.changes) return code;
  }
  throw Error("Could not generate a pairing code");
}

export async function clickerPairingCode(request: Request, env: Env, id: string): Promise<Response> {
  if (!(await env.AUTH_LIMIT.limit({ key: `pairing:${id}:${request.headers.get("CF-Connecting-IP") ?? "local"}` })).success)
    return json({ error: "Too many pairing requests. Try again in a minute." }, 429);
  const raw = await request.text();
  if (raw.length > 256) return json({ error: "Request too large" }, 413);
  let input: { token?: unknown; roll?: unknown };
  try { input = JSON.parse(raw); } catch { return json({ error: "Invalid request" }, 400); }
  if (!input || typeof input.token !== "string" || !validToken.test(input.token) || typeof input.roll !== "boolean")
    return json({ error: "Invalid pairing request" }, 400);
  const clicker = await env.DB.prepare("SELECT token_hash FROM clickers WHERE id = ? AND revoked = 0").bind(id).first<{ token_hash: string }>();
  if (!clicker || clicker.token_hash !== await hash(input.token)) return json({ error: "Clicker unavailable" }, 403);
  const code = await reusableCode(env, id, input.roll);
  await env.CLICKERS.get(env.CLICKERS.idFromName(id)).refresh(id);
  return json({ code });
}

export async function registerClicker(request: Request, env: Env): Promise<Response> {
  if (!(await env.CREATE_LIMIT.limit({ key: `clicker:${request.headers.get("CF-Connecting-IP") ?? "local"}` })).success)
    return json({ error: "Please wait a minute before linking another clicker." }, 429);
  const raw = await request.text();
  if (raw.length > 1024) return json({ error: "Request too large" }, 413);
  let input: { name?: unknown; id?: unknown; token?: unknown; invite?: unknown; transmitterId?: unknown };
  try { input = JSON.parse(raw); } catch { return json({ error: "Invalid request" }, 400); }
  if (!input || typeof input.name !== "string" || !input.name.trim() || input.name.length > 80)
    return json({ error: "Clicker name must be 1–80 characters" }, 400);
  if (input.transmitterId !== undefined && (!validTransmitterId(input.transmitterId) || !validTransmitterName(input.name)))
    return json({ error: "Invalid remote identity" }, 400);
  const id = input.id ?? hex(16), token = input.token ?? hex(32);
  if (typeof id !== "string" || !validId.test(id) || typeof token !== "string" || !validToken.test(token))
    return json({ error: "Invalid clicker credentials" }, 400);
  if (await env.DB.prepare("SELECT id FROM rooms WHERE id = ?").bind(id).first()) return json({ error: "Clicker unavailable" }, 403);
  if (input.invite !== undefined) return redeemClickerInvite(env, input.invite, id, token, input.name.trim());
  const digest = await hash(token);
  const existing = await env.DB.prepare("SELECT * FROM clickers WHERE id = ?").bind(id).first<Clicker>();
  if (existing && (existing.revoked || existing.token_hash !== digest)) return json({ error: "Clicker unavailable" }, 403);
  if (!existing) await env.DB.prepare("INSERT INTO clickers (id, token_hash, name, created_at, last_seen, transmitter_id) VALUES (?, ?, ?, ?, ?, ?)").bind(id, digest, input.name.trim(), Date.now(), Date.now(), input.transmitterId ?? null).run();
  else if (input.transmitterId !== undefined) await env.DB.prepare("UPDATE clickers SET name = ?, transmitter_id = ? WHERE id = ? AND token_hash = ? AND revoked = 0").bind(input.name.trim(), input.transmitterId, id, digest).run();
  return json({ v: 1, room: id, token }, existing ? 200 : 201);
}

export async function clickerAccount(request: Request, env: Env, user: string): Promise<Response | undefined> {
  const path = new URL(request.url).pathname;
  const invitation = /^\/api\/rooms\/([a-f0-9]{32})\/clicker-link$/.exec(path);
  if (invitation && request.method === "POST") return json({ error: "Browser clicker links have been retired. Use a pairing code in Clikka Desktop." }, 410);
  if (path === "/api/clickers/link" && request.method === "POST") {
    const { code } = await request.json<{ code: unknown }>();
    if (typeof code !== "string" || !/^[A-Z2-9]{8}$/.test(code.replace(/[\s-]/g, "").toUpperCase())) return json({ error: "Enter the eight-character code shown on your clicker." }, 400);
    const digest = await hash(code.replace(/[\s-]/g, "").toUpperCase());
    const subscribed = await env.DB.prepare("INSERT INTO clicker_subscribers (clicker_id, user_id) SELECT id, ? FROM clickers WHERE pairing_hash = ? AND pairing_nonce IS NOT NULL AND revoked = 0 ON CONFLICT(clicker_id, user_id) DO UPDATE SET user_id = excluded.user_id RETURNING clicker_id")
      .bind(user, digest).first<{ clicker_id: string }>();
    if (subscribed) {
      await env.CLICKERS.get(env.CLICKERS.idFromName(subscribed.clicker_id)).refresh(subscribed.clicker_id);
      return json({ ok: true });
    }
    const claimed = await env.DB.prepare("UPDATE clickers SET user_id = ?, pairing_hash = NULL, pairing_expires = 0 WHERE pairing_hash = ? AND pairing_nonce IS NULL AND pairing_expires > ? AND user_id IS NULL AND revoked = 0 RETURNING id")
      .bind(user, digest, Date.now()).first<{ id: string }>();
    if (!claimed) return json({ error: "Code expired or already used. Request a new code on the clicker." }, 400);
    await env.CLICKERS.get(env.CLICKERS.idFromName(claimed.id)).refresh(claimed.id);
    return json({ ok: true });
  }
  if (path === "/api/clickers/routes" && request.method === "POST") {
    const { routes } = await request.json<{ routes: { id: string; channels: string[] }[] }>();
    if (!Array.isArray(routes) || routes.length > 100 || routes.some(r => !r || typeof r.id !== "string" || !validId.test(r.id) || !Array.isArray(r.channels) || r.channels.length > 20 || r.channels.some(c => typeof c !== "string" || !validId.test(c)) || new Set(r.channels).size !== r.channels.length) || new Set(routes.map(r => r.id)).size !== routes.length) return json({ error: "Invalid routing" }, 400);
    const owned = await env.DB.prepare("SELECT clicker_id AS id FROM clicker_access WHERE user_id = ?").bind(user).all<{ id: string }>();
    const allowed = await env.DB.prepare("SELECT id FROM rooms WHERE user_id = ? AND revoked = 0").bind(user).all<{ id: string }>();
    if (routes.some(r => !owned.results.some(d => d.id === r.id) || r.channels.some(c => !allowed.results.some(a => a.id === c)))) return json({ error: "Choose clickers and channels from your account" }, 403);
    const statements = routes.flatMap(r => [env.DB.prepare("DELETE FROM clicker_routes WHERE clicker_id = ? AND room_id IN (SELECT id FROM rooms WHERE user_id = ?)").bind(r.id, user), ...r.channels.map(c => env.DB.prepare("INSERT INTO clicker_routes (clicker_id, room_id) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM clicker_access WHERE clicker_id = ? AND user_id = ?) AND EXISTS (SELECT 1 FROM rooms WHERE id = ? AND user_id = ? AND revoked = 0)").bind(r.id, c, r.id, user, c, user))]);
    try { if (statements.length) await env.DB.batch(statements); }
    catch (error) {
      if (String(error).includes("clicker_channel_limit")) return json({ error: "This clicker supports up to 20 channels across its listeners." }, 409);
      throw error;
    }
    await Promise.all(routes.map(r => env.CLICKERS.get(env.CLICKERS.idFromName(r.id)).refresh(r.id)));
    return json({ ok: true });
  }
  const route = /^\/api\/clickers\/([a-f0-9]{32})\/(pause|unlink)$/.exec(path);
  if (!route || request.method !== "POST") return;
  const owned = await env.DB.prepare("SELECT clicker_id FROM clicker_access WHERE clicker_id = ? AND user_id = ?").bind(route[1], user).first();
  if (!owned) return json({ error: "Clicker not found" }, 404);
  if (route[2] === "pause") {
    const input = await request.json<{ paused?: unknown }>();
    if (typeof input?.paused !== "boolean") return json({ error: "Invalid pause state" }, 400);
    if (input.paused) {
      await env.DB.prepare("INSERT OR IGNORE INTO clicker_pauses (clicker_id, user_id) SELECT clicker_id, user_id FROM clicker_access WHERE clicker_id = ? AND user_id = ?").bind(route[1], user).run();
    } else {
      await env.DB.prepare("DELETE FROM clicker_pauses WHERE clicker_id = ? AND user_id = ?").bind(route[1], user).run();
    }
    await env.CLICKERS.get(env.CLICKERS.idFromName(route[1])).refresh(route[1]);
    return json({ ok: true });
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM clicker_routes WHERE clicker_id = ? AND room_id IN (SELECT id FROM rooms WHERE user_id = ?)").bind(route[1], user),
    env.DB.prepare("DELETE FROM clicker_pauses WHERE clicker_id = ? AND user_id = ?").bind(route[1], user),
    env.DB.prepare("DELETE FROM clicker_subscribers WHERE clicker_id = ? AND user_id = ?").bind(route[1], user),
    env.DB.prepare(`UPDATE clickers SET
      revoked = CASE WHEN pairing_nonce IS NULL THEN 1 ELSE revoked END,
      pairing_hash = CASE WHEN pairing_nonce IS NULL THEN NULL ELSE pairing_hash END,
      user_id = CASE WHEN pairing_nonce IS NOT NULL THEN NULL ELSE user_id END
      WHERE id = ? AND user_id = ?`).bind(route[1], user),
  ]);
  await env.CLICKERS.get(env.CLICKERS.idFromName(route[1])).refresh(route[1]);
  return json({ ok: true });
}

export class CloudClicker extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  private send(ws: WebSocket, data: object) { try { ws.send(JSON.stringify({ v: 1, ...data })); } catch { try { ws.close(1011, "Reconnect"); } catch {} } }
  async fetch(request: Request): Promise<Response> {
    const id = new URL(request.url).pathname.split("/")[3];
    const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
    const clicker = await this.env.DB.prepare("SELECT * FROM clickers WHERE id = ?").bind(id).first<Clicker>();
    if (!clicker || !validToken.test(token) || clicker.token_hash !== await hash(token)) return json({ error: "Unauthorized" }, 401);
    if (clicker.revoked) {
      // Browsers hide failed-upgrade response bodies; return the same unlink signal as a live connection.
      const pair = new WebSocketPair();
      pair[1].accept();
      pair[1].close(1008, "Clicker unlinked");
      return new Response(null, { status: 101, webSocket: pair[0], headers: cueProtocolHeaders(request) });
    }
    await this.ctx.storage.put("id", id);
    await this.env.DB.prepare("UPDATE clickers SET last_seen = MAX(last_seen, ?) WHERE id = ?").bind(Date.now(), id).run();
    // An authenticated reconnect must recover even if the previous transport never closed.
    for (const previous of this.ctx.getWebSockets()) {
      const member = previous.deserializeAttachment() as Member;
      previous.serializeAttachment({ ...member, replaced: true, pending: [] });
      try { previous.close(1000, "Clicker reconnected"); } catch {}
    }
    const pair = new WebSocketPair(), ws = pair[1];
    const region = senderRegion(request);
    this.ctx.acceptWebSocket(ws, region ? [region] : []);
    const member: Member = { session: hex(16), seq: 0, window: Date.now(), count: 0, pending: [], lastSeen: Date.now(), persistedAt: Date.now(),
      identity: { transmitterId: clicker.transmitter_id || id, transmitterName: clicker.name } };
    ws.serializeAttachment(member);
    this.send(ws, { type: "ready", account: true, batteryTelemetry: true, session: member.session, now: Date.now(), receivers: 0 });
    await this.refresh(id);
    return new Response(null, { status: 101, webSocket: pair[0], headers: cueProtocolHeaders(request) });
  }
  async lastSeen(): Promise<number> {
    return Math.max(0, ...this.ctx.getWebSockets().map(ws => Math.max((ws.deserializeAttachment() as Member).lastSeen ?? 0, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0)));
  }
  async status(): Promise<{ lastSeen: number; batteryPercent: number | null }> {
    const batteryPercent = await this.ctx.storage.get<number | null>("batteryPercent");
    return { lastSeen: await this.lastSeen(), batteryPercent: batteryPercent ?? null };
  }
  private async persistSeen(at: number) {
    const id = await this.ctx.storage.get<string>("id");
    if (id) await this.env.DB.prepare("UPDATE clickers SET last_seen = MAX(last_seen, ?) WHERE id = ?").bind(at, id).run();
  }
  private activity(ws: WebSocket, member: Member, now: number) {
    member.lastSeen = now;
    if (now - (member.persistedAt ?? 0) >= 60000) { member.persistedAt = now; this.ctx.waitUntil(this.persistSeen(now)); }
    ws.serializeAttachment(member);
  }
  async refresh(id: string): Promise<void> {
    const sockets = this.ctx.getWebSockets().filter(ws => !(ws.deserializeAttachment() as Member).replaced);
    if (!sockets.length) return;
    const clicker = await this.env.DB.prepare("SELECT * FROM clickers WHERE id = ?").bind(id).first<Clicker>();
    if (!clicker || clicker.revoked) { for (const ws of sockets) ws.close(1008, "Clicker unlinked"); return; }
    const subscriber = await this.env.DB.prepare("SELECT user_id FROM clicker_access WHERE clicker_id = ? LIMIT 1").bind(id).first();
    if (!subscriber) {
      const code = clicker.pairing_nonce ? await reusableCode(this.env, id, false) : await pairing(this.env, id);
      for (const ws of sockets) this.send(ws, { type: "pairing", code, ...(clicker.pairing_nonce ? {} : { expiresIn: 600 }) });
      if (clicker.pairing_nonce) await this.ctx.storage.deleteAlarm();
      else await this.ctx.storage.setAlarm(Date.now() + 600000);
      return;
    }
    await this.ctx.storage.deleteAlarm();
    const routes = await this.routes(id);
    const counts = await Promise.all(routes.map(r => this.env.ROOMS.get(this.env.ROOMS.idFromName(r.id)).listenerCount()));
    for (const ws of sockets) {
      this.send(ws, { type: "linked", channelCount: routes.length });
      this.send(ws, { type: "presence", receivers: counts.reduce((a, b) => a + b, 0) });
    }
  }
  private async routes(id: string) {
    const result = await this.env.DB.prepare(`SELECT rooms.id, rooms.name FROM clicker_routes
      JOIN channel_access rooms ON rooms.id = clicker_routes.room_id
      JOIN clicker_access ON clicker_access.clicker_id = clicker_routes.clicker_id AND clicker_access.user_id = rooms.user_id
      WHERE clicker_routes.clicker_id = ? AND rooms.pro_until > ?
        AND NOT EXISTS (SELECT 1 FROM clicker_pauses WHERE clicker_id = clicker_routes.clicker_id AND user_id = rooms.user_id)`).bind(id, Date.now()).all<{ id: string; name: string }>();
    return result.results;
  }
  async alarm(): Promise<void> { const id = await this.ctx.storage.get<string>("id"); if (id) await this.refresh(id); }
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const member = ws.deserializeAttachment() as Member;
    if (member.replaced) return;
    if (typeof raw !== "string" || raw.length > 512) { ws.close(1008, "Invalid message"); return; }
    const now = Date.now();
    if (now - member.window >= 1000) { member.window = now; member.count = 0; }
    if (++member.count > 40) { ws.close(1008, "Rate exceeded"); return; }
    ws.serializeAttachment(member);
    let m: Record<string, unknown>;
    try { m = JSON.parse(raw); } catch { ws.close(1008, "Invalid JSON"); return; }
    if (!m || m.v !== 1) { ws.close(1008, "Invalid protocol"); return; }
    if (m.type === "sync" && Number.isSafeInteger(m.nonce)) {
      const identity = deviceIdentity(m);
      if (identity) this.updateIdentity(member, identity);
      this.activity(ws, member, now);
      this.send(ws, { type: "sync", nonce: m.nonce, now });
      return;
    }
    if (m.type === "battery") {
      const percent = m.batteryPercent;
      if (percent !== null && (typeof percent !== "number" || !Number.isInteger(percent) || percent < 0 || percent > 100)) {
        ws.close(1008, "Invalid battery percentage"); return;
      }
      this.activity(ws, member, now);
      await this.ctx.storage.put("batteryPercent", percent);
      return;
    }
    const transportId = `${member.session}:${m.seq}`;
    const idempotencyKey = m.idempotencyKey === undefined ? transportId : m.idempotencyKey;
    if (m.type !== "click" || !Number.isSafeInteger(m.seq) || Number(m.seq) <= member.seq || Number(m.seq) > 0xffffffff ||
        !["previous", "next"].includes(String(m.button)) || !Number.isSafeInteger(m.sentAt) ||
        (idempotencyKey !== transportId && !validIdempotencyKey(idempotencyKey, m.transmitterId)) ||
        (m.transmitterId !== undefined && !validTransmitterId(m.transmitterId)) ||
        (m.transmitterName !== undefined && !validTransmitterName(m.transmitterName))) {
      ws.close(1008, "Invalid click"); return;
    }
    member.seq = Number(m.seq);
    this.activity(ws, member, now);
    const id = transportId;
    member.pending = [...member.pending.slice(-31), id]; ws.serializeAttachment(member);
    if (Number(m.sentAt) > now + 100 || now - Number(m.sentAt) >= 750) { await this.result(id, "rejected"); return; }
    const deviceId = await this.ctx.storage.get<string>("id");
    if (!deviceId) { await this.result(id, "rejected"); return; }
    // Older firmware supplies its hardware ID on clicks rather than during sync.
    const registered = !member.identity
      ? await this.env.DB.prepare("SELECT name, transmitter_id FROM clickers WHERE id = ?").bind(deviceId).first<Pick<Clicker, "name" | "transmitter_id">>()
      : undefined;
    const identity = {
      transmitterId: validTransmitterId(m.transmitterId) ? m.transmitterId : member.identity?.transmitterId || registered?.transmitter_id || deviceId,
      transmitterName: validTransmitterName(m.transmitterName) ? m.transmitterName : member.identity?.transmitterName || registered?.name || "Cloud remote",
    };
    const current = ws.deserializeAttachment() as Member;
    if (!current.replaced && current.seq === member.seq) {
      this.updateIdentity(current, identity);
      ws.serializeAttachment(current);
    }
    const routes = await this.routes(deviceId);
    // A reboot can replace this socket while the route lookup is in flight.
    if ((ws.deserializeAttachment() as Member).replaced) return;
    const deliveries = await Promise.all(routes.map(r => this.env.ROOMS.get(this.env.ROOMS.idFromName(r.id)).publishClicker(deviceId, { id, idempotencyKey, button: String(m.button), sentAt: Number(m.sentAt), ...identity })));
    if (!deliveries.some(Boolean)) await this.result(id, "rejected");
  }
  private updateIdentity(member: Member, identity: DeviceIdentity) {
    if (member.identity?.transmitterId === identity.transmitterId && member.identity.transmitterName === identity.transmitterName) return;
    member.identity = identity;
    this.ctx.waitUntil((async () => {
      const id = await this.ctx.storage.get<string>("id");
      if (id) await this.env.DB.prepare("UPDATE clickers SET name = ?, transmitter_id = ? WHERE id = ? AND revoked = 0").bind(identity.transmitterName, identity.transmitterId, id).run();
    })());
  }
  async result(id: string, status: string, owner?: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      const member = ws.deserializeAttachment() as Member;
      if (member.pending.includes(id)) {
        member.pending = member.pending.filter(value => value !== id); ws.serializeAttachment(member);
        this.send(ws, { type: "result", id, status });
        if (status === "submitted") {
          const region = this.ctx.getTags(ws).find(validRegion);
          reportActivity(this.ctx, this.env, region, owner);
        }
      }
    }
  }
  webSocketClose(ws: WebSocket) { this.ctx.waitUntil(this.persistSeen(Date.now())); try { ws.close(1000); } catch {} }
  webSocketError(ws: WebSocket) { this.webSocketClose(ws); }
}
