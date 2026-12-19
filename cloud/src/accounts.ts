import { integrationAccount } from "./integration-account";
import { listenerToken } from "./listeners";
import type { Env } from "./index";
import { auth } from "./auth";
import { clickerAccount } from "./clickers";
import { getBilling, stripe, webhook } from "./billing";

const activeQuantity = "COALESCE(SUM(CASE WHEN until_ms > ? THEN quantity ELSE 0 END), 0)";
const capacity = `SELECT ${activeQuantity} FROM effective_channel_capacity WHERE user_id = ?`;
const used = "SELECT COUNT(*) FROM rooms WHERE user_id = ? AND revoked = 0";

export const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, "0")).join("");
export async function hash(value: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), b => b.toString(16).padStart(2, "0")).join("");
}
export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
export async function accounts(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url), path = url.pathname;
  if (path === "/api/billing/webhook" && request.method === "POST") return webhook(request, env);
  if (path === "/api/config") return json({ google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), email: env.EMAIL_ENABLED === "true", billing: !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_YEARLY_PRICE) });
  if (url.origin !== env.APP_ORIGIN) return json({ error: "Manage your account in Clikka Companion" }, 403);
  if (!["GET", "HEAD"].includes(request.method) && request.headers.get("Origin") !== env.APP_ORIGIN) return json({ error: "Invalid origin" }, 403);
  if (Number(request.headers.get("Content-Length") ?? 0) > 16384) return json({ error: "Request too large" }, 413);
  if (request.method !== "GET" && !(await env.AUTH_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") ?? "local" })).success) return json({ error: "Too many requests. Try again in a minute." }, 429);
  const identity = auth(env);
  if (path.startsWith("/api/auth/")) return identity.handler(request);
  const session = await identity.api.getSession({ headers: request.headers });
  if (!session) return json({ error: "Sign in to your Clikka account" }, 401);
  const user = session.user;
  if (!user.emailVerified) return json({ error: "Verify your email first" }, 403);
  if (path === "/api/integrations" || path.startsWith("/api/integrations/")) return integrationAccount(request, env, user.id);
  const clickerResponse = await clickerAccount(request, env, user.id);
  if (clickerResponse) return clickerResponse;
  if (path === "/api/account" && request.method === "GET") {
    const now = Date.now();
    const rooms = await env.DB.prepare(`SELECT r.id, r.name, r.created_at, r.revoked, COALESCE(a.pro_until, 0) AS pro_until,
      CASE WHEN a.pro_until > ? THEN 'active' ELSE 'free' END AS status, COALESCE(b.trial_used, 0) AS trial_used
      FROM rooms r LEFT JOIN channel_access a ON a.id = r.id LEFT JOIN billing b ON b.user_id = r.user_id
      WHERE r.user_id = ? ORDER BY r.created_at DESC, r.id DESC`).bind(now, user.id).all();
    const { channel_limit: channelLimit, trial_until: trialUntil } = (await env.DB.prepare(`SELECT ${activeQuantity} AS channel_limit,
      COALESCE(MAX(CASE WHEN is_trial = 1 THEN until_ms END), 0) AS trial_until FROM effective_channel_capacity WHERE user_id = ?`)
      .bind(now, user.id).first<{ channel_limit: number; trial_until: number }>())!;
    const devices = await env.DB.prepare(`SELECT clickers.id, COALESCE(transmitter_id, clickers.id) AS transmitterId, name, last_seen, pairing_nonce IS NOT NULL AS reusable_pairing,
      clicker_pauses.clicker_id IS NOT NULL AS paused
      FROM clickers JOIN clicker_access ON clicker_access.clicker_id = clickers.id
      LEFT JOIN clicker_pauses ON clicker_pauses.clicker_id = clickers.id AND clicker_pauses.user_id = clicker_access.user_id
      WHERE clicker_access.user_id = ? ORDER BY last_seen DESC, created_at DESC`).bind(user.id).all<{ id: string; transmitterId: string; name: string; last_seen: number; reusable_pairing: number; paused: number }>();
    const liveDevices = await Promise.all(devices.results.map(async d => {
      const status = await env.CLICKERS.get(env.CLICKERS.idFromName(d.id)).status();
      return { ...d, last_seen: Math.max(d.last_seen, status.lastSeen), batteryPercent: status.batteryPercent };
    }));
    liveDevices.sort((a, b) => b.last_seen - a.last_seen);
    const routes = await env.DB.prepare("SELECT clicker_routes.clicker_id, room_id FROM clicker_routes JOIN rooms ON rooms.id = clicker_routes.room_id JOIN clicker_access ON clicker_access.clicker_id = clicker_routes.clicker_id AND clicker_access.user_id = rooms.user_id WHERE rooms.user_id = ? AND rooms.revoked = 0").bind(user.id).all<{ clicker_id: string; room_id: string }>();
    const billing = await getBilling(env, user.id);
    return json({
      devices: liveDevices.map(d => ({ ...d, paused: !!d.paused, channels: routes.results.filter(r => r.clicker_id === d.id).map(r => r.room_id) })),
      user: { name: user.name, email: user.email }, pro: !!channelLimit,
      billing: {
        channelLimit, hasCustomer: !!billing?.customer_id,
        status: trialUntil > now ? "trialing" : billing?.status ?? "free",
        until: trialUntil || billing?.pro_until || 0, trialUntil,
        trialUsed: !!billing?.trial_used || (trialUntil > 0 && trialUntil <= now),
      },
      rooms: rooms.results,
    });
  }
  if (path === "/api/billing/sync" && request.method === "POST") {
    const billing = await getBilling(env, user.id);
    if (billing?.customer_id) await env.BILLING.get(env.BILLING.idFromName(user.id)).sync(billing.customer_id);
    return json({ ok: true });
  }
  if (path === "/api/billing/checkout" && request.method === "POST") {
    const { interval, desktop } = await request.json<{ interval: string; desktop?: boolean }>();
    return json({ url: await env.BILLING.get(env.BILLING.idFromName(user.id)).checkout(user, interval, desktop === true) });
  }
  if (path === "/api/billing/portal" && request.method === "POST") {
    const billing = await getBilling(env, user.id);
    if (!billing?.customer_id) return json({ error: "No billing account yet" }, 400);
    const { desktop } = await request.json<{ desktop?: boolean }>();
    return json({ url: (await stripe(env).billingPortal.sessions.create({ customer: billing.customer_id, return_url: `${env.APP_ORIGIN}/${desktop === true ? "desktop-billing" : "#account"}` })).url });
  }
  if (path === "/v1/rooms" && request.method === "POST") {
    if (!(await env.CREATE_LIMIT.limit({ key: user.id })).success) return json({ error: "Too many channels. Try again in a minute." }, 429);
    const { name } = await request.json<{ name: string }>();
    if (typeof name !== "string" || !name.trim() || name.length > 80) return json({ error: "Channel name must be 1–80 characters" }, 400);
    const full = () => json({ error: "Channel limit reached. Increase your account’s channel quantity in billing." }, 409);
    const available = `(${used}) < (${capacity})`;
    if (!await env.DB.prepare(`SELECT ${available} AS available`).bind(user.id, Date.now(), user.id).first<number>("available")) return full();
    const room = hex(16), txToken = hex(32), clientToken = hex(32);
    await env.ROOMS.get(env.ROOMS.idFromName(room), { locationHint: "oc" }).initialize({ tx: await hash(txToken), client: await hash(clientToken) }, 0);
    const created = await env.DB.prepare(`INSERT INTO rooms (id, user_id, name, created_at) SELECT ?, ?, ?, ? WHERE ${available}`)
      .bind(room, user.id, name.trim(), Date.now(), user.id, Date.now(), user.id).run();
    if (!created.meta.changes) return full();
    return json({ v: 1, room, txToken, clientToken }, 201);
  }
  const listener = /^\/api\/rooms\/([a-f0-9]{32})\/listener$/.exec(path);
  if (listener && request.method === "POST") {
    const room = listener[1];
    const channel = await env.DB.prepare("SELECT pro_until FROM channel_access WHERE id = ? AND user_id = ?").bind(room, user.id).first<{ pro_until: number }>();
    if (!channel) return json({ error: "Channel not found" }, 404);
    if (channel.pro_until <= Date.now()) return json({ error: "This channel exceeds your account’s channel limit" }, 402);
    return json({ v: 1, room, txToken: "", clientToken: await listenerToken(env, room, user.id) });
  }
  const rename = /^\/api\/rooms\/([a-f0-9]{32})\/rename$/.exec(path);
  if (rename && request.method === "POST") {
    const { name } = await request.json<{ name: unknown }>();
    if (typeof name !== "string" || !name.trim() || name.length > 80) return json({ error: "Channel name must be 1–80 characters" }, 400);
    const changed = await env.DB.prepare("UPDATE rooms SET name = ? WHERE id = ? AND user_id = ? AND revoked = 0 RETURNING id").bind(name.trim(), rename[1], user.id).first();
    return changed ? json({ ok: true }) : json({ error: "Channel not found" }, 404);
  }
  const room = /^\/api\/rooms\/([a-f0-9]{32})\/revoke$/.exec(path);
  if (room && request.method === "POST") {
    await env.BILLING.get(env.BILLING.idFromName(user.id)).revoke(user.id, room[1]);
    return json({ ok: true });
  }
  return json({ error: "Not found" }, 404);
}
