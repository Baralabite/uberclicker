import { deviceIdentity, validTransmitterId, validTransmitterName, type DeviceIdentity } from "../../contracts/device-identity";
import { validListener } from "./listeners";
import { DurableObject } from "cloudflare:workers";
import { senderRegion, reportActivity, publicActivity, type GlobeActivity } from "./activity";
export { GlobeActivity } from "./activity";

import { accounts, hex, hash, json } from "./accounts";
import { integrationRequest } from "./integrations";
import { cueProtocol, cueProtocolHeaders, validIdempotencyKey } from "./cue-protocol";
import { clickerPairingCode, registerClicker, type CloudClicker } from "./clickers";
export { CloudClicker } from "./clickers";
import type { BillingAccount } from "./billing-account";
export { BillingAccount } from "./billing-account";

export interface Env {
  ACTIVITY: DurableObjectNamespace<GlobeActivity>;
  ROOMS: DurableObjectNamespace<ClickRoom>;
  CLICKERS: DurableObjectNamespace<CloudClicker>;
  CREATE_LIMIT: RateLimit;
  AUTH_LIMIT: RateLimit;
  INTEGRATION_LIMIT: RateLimit;
  DB: D1Database;
  BILLING: DurableObjectNamespace<BillingAccount>;
  EMAIL: SendEmail;
  EMAIL_ENABLED: string;
  APP_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  STRIPE_MONTHLY_PRICE?: string; // Archived price, retained only to reconcile legacy subscriptions.
  STRIPE_YEARLY_PRICE: string;
}
type RoutedClick = { id: string; idempotencyKey?: string; button: string; sentAt: number; transmitterId: string; transmitterName: string };
type Role = "tx" | "client" | "manual";
type Member = {
  role: Role; session: string; seq: number; armed: boolean;
  window: number; count: number; pending: string[]; warmUntil: number; routed?: Record<string, string>; identity?: DeviceIdentity;
};
type Credentials = { tx: string; client: string };
const TTL = 750;
const tokenPattern = /^[a-f0-9]{64}$/;
const roomPattern = /^[a-f0-9]{32}$/;

async function roomBatteries(request: Request, env: Env, room: string): Promise<Response> {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "")?.[1] ?? "";
  if (!await validListener(env, room, token)) return json({ error: "Unauthorized" }, 401);
  const channel = await env.DB.prepare("SELECT user_id, pro_until FROM channel_access WHERE id = ?")
    .bind(room).first<{ user_id: string; pro_until: number }>();
  if (!channel || channel.pro_until <= Date.now()) return json({ error: "Clikka Pro required" }, 402);
  if (!(await env.INTEGRATION_LIMIT.limit({ key: "batteries:" + room })).success) {
    return json({ error: "Too many requests" }, 429);
  }
  const devices = await env.DB.prepare(`SELECT c.id, COALESCE(c.transmitter_id, c.id) AS transmitterId, c.name
    FROM clicker_routes r JOIN clickers c ON c.id = r.clicker_id
    JOIN clicker_access a ON a.clicker_id = c.id AND a.user_id = ?
    WHERE r.room_id = ? AND c.revoked = 0 ORDER BY c.id`)
    .bind(channel.user_id, room).all<{ id: string; transmitterId: string; name: string }>();
  const readings = await Promise.all(devices.results.map(async device => {
    const { batteryPercent } = await env.CLICKERS.get(env.CLICKERS.idFromName(device.id)).status();
    return { ...device, batteryPercent };
  }));
  return json({ v: 1, room, devices: readings });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/v1/activity" && request.method === "GET") return publicActivity(env);
    if (url.pathname === "/v1/activity/live" && request.method === "GET") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
      return env.ACTIVITY.getByName("world").fetch("https://activity.internal/", { headers: { Upgrade: "websocket" } });
    }
    // The previous Clikka Desktop release uses the original account host and its cookies.
    if (url.origin === "https://app.uberclicker.com") env = { ...env, APP_ORIGIN: url.origin };
    if (["/v1/channel", "/v1/cues", "/mcp"].includes(url.pathname)) {
      try { return await integrationRequest(request, env, ctx); }
      catch { return json({ error: "Integration unavailable. Check output before sending another cue." }, 503); }
    }
    const pairingRoute = /^\/v1\/clickers\/([a-f0-9]{32})\/pairing$/.exec(url.pathname);
    if ((url.pathname === "/v1/clickers" || pairingRoute) && ["POST", "OPTIONS"].includes(request.method)) {
      const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" };
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
      let response: Response;
      try { response = pairingRoute ? await clickerPairingCode(request, env, pairingRoute[1]) : await registerClicker(request, env); }
      catch { response = json({ error: "Could not link clicker. Try again." }, 503); }
      for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      return response;
    }
    if (url.pathname === "/health" && request.method === "GET") return json({ service: "clikka-cloud", protocol: 1 });
    const batteries = /^\/v1\/rooms\/([a-f0-9]{32})\/batteries$/.exec(url.pathname);
    if (batteries && request.method === "GET") {
      try { return await roomBatteries(request, env, batteries[1]); }
      catch { return json({ error: "Battery readings unavailable" }, 503); }
    }
    if (url.pathname.startsWith("/api/") || url.pathname === "/v1/rooms") {
      try { return await accounts(request, env); }
      catch (e) {
        // Provider failures must not leak credentials or personal information.
        console.error("Account request failed", e instanceof Error ? e.name : "Error");
        return json({ error: "This request could not be completed. Please try again." }, 503);
      }
    }
    if (["GET", "HEAD"].includes(request.method)) {
      if (url.origin === env.APP_ORIGIN && url.pathname === "/desktop-billing") {
        return new Response(request.method === "HEAD" ? null : "Return to Clikka Desktop to refresh your account. You can close this tab.", {
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
      if ((url.origin === env.APP_ORIGIN && !url.pathname.startsWith("/v1/")) ||
          url.pathname === "/setup" || url.pathname.startsWith("/setup/")) {
        return Response.redirect("https://clikka.org/#downloads", 302);
      }
    }
    const route = /^\/v1\/rooms\/([a-f0-9]{32})\/(tx|client|manual)$/.exec(url.pathname);
    if (!route || request.method !== "GET" || !roomPattern.test(route[1])) return json({ error: "Not found" }, 404);
    const upgrade = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
    if (!upgrade && route[2] !== "manual") return json({ error: "WebSocket required" }, 426);
    const protocols = request.headers.get("Sec-WebSocket-Protocol")?.split(",").map(s => s.trim()) ?? [];
    const browserToken = protocols.find(p => /^auth\.[a-f0-9]{64}$/.test(p))?.slice(5);
    if (route[2] === "tx" && cueProtocol(request) && browserToken) {
      const headers = new Headers(request.headers); headers.set("Authorization", `Bearer ${browserToken}`);
      request = new Request(request, { headers });
    }
    const auth = request.headers.get("Authorization") ?? "";
    if (route[2] !== "manual" && !/^Bearer [a-f0-9]{64}$/.test(auth)) return json({ error: "Unauthorized" }, 401);
    if (route[2] === "tx" && await env.DB.prepare("SELECT id FROM clickers WHERE id = ?").bind(route[1]).first()) {
      return env.CLICKERS.get(env.CLICKERS.idFromName(route[1])).fetch(request);
    }
    // Existing anonymous rooms have no owner and cannot bypass the Pro entitlement.
    const billing = await env.DB.prepare("SELECT name, pro_until FROM channel_access WHERE id = ?").bind(route[1]).first<{ name: string; pro_until: number }>();
    if (route[2] === "manual" && !billing) return json({ error: "This channel is unavailable. Check the link with its owner." }, 404);
    if (!billing || billing.pro_until <= Date.now()) return json({ error: "This channel is outside the account’s channel allowance" }, 402);
    if (!upgrade) return json({ name: billing.name });
    const stub = env.ROOMS.get(env.ROOMS.idFromName(route[1]));
    await stub.refreshEntitlement(route[1]);
    return stub.fetch(request);
  },
} satisfies ExportedHandler<Env>;

export class ClickRoom extends DurableObject<Env> {
  // Several receivers can acknowledge one cue. Keep only recent transport
  // IDs in this room's memory, never in the public globe or its storage.
  private reported = new Set<string>();
  private owner?: string;
  private proUntil = 0;
  private warm?: ReturnType<typeof setTimeout>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      const room = await ctx.storage.get<string>("roomId");
      if (room) await this.loadEntitlement(room);
    });
    this.updateWarmth();
  }

  async initialize(credentials: Credentials, proUntil: number): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      if (await this.ctx.storage.get("credentials")) throw new Error("Room already exists");
      await this.ctx.storage.put({ credentials, proUntil });
      this.proUntil = proUntil;
      if (proUntil > Date.now()) await this.ctx.storage.setAlarm(proUntil);
    });
  }

  async refreshEntitlement(room: string): Promise<void> {
    await this.ctx.storage.put("roomId", room);
    await this.ctx.blockConcurrencyWhile(() => this.loadEntitlement(room));
  }
  private async loadEntitlement(room: string) {
    const channel = await this.env.DB.prepare("SELECT user_id, pro_until FROM channel_access WHERE id = ?")
      .bind(room).first<{ user_id: string; pro_until: number }>();
    this.owner = channel?.user_id;
    await this.setEntitlement(channel?.pro_until ?? 0);
  }

  async setEntitlement(until: number): Promise<void> {
    this.proUntil = until;
    await this.ctx.storage.put("proUntil", until);
    if (until <= Date.now()) {
      await this.ctx.storage.deleteAlarm();
      for (const ws of this.ctx.getWebSockets()) try { ws.close(1008, "Clikka Pro access ended"); } catch {}
    } else await this.ctx.storage.setAlarm(until);
  }
  async alarm(): Promise<void> {
    if (this.proUntil <= Date.now()) await this.setEntitlement(0);
  }

  async fetch(request: Request): Promise<Response> {
    if (this.proUntil <= Date.now()) return json({ error: "Clikka Pro required" }, 402);
    const role = new URL(request.url).pathname.split("/").pop() as Role;
    if (role !== "tx" && role !== "client" && role !== "manual") return json({ error: "Not found" }, 404);
    const credentials = await this.ctx.storage.get<Credentials>("credentials");
    const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
    if (!credentials) return json({ error: "Unauthorized" }, 401);
    if (role !== "manual") {
      if (!tokenPattern.test(token)) return json({ error: "Unauthorized" }, 401);
      const legacy = await hash(token) === credentials[role];
      const room = new URL(request.url).pathname.split("/")[3];
      if (!legacy && !(role === "client" && await validListener(this.env, room, token))) return json({ error: "Unauthorized" }, 401);
    }
    if (this.proUntil <= Date.now()) return json({ error: "Clikka Pro required" }, 402);
    const connections = role === "tx" ? this.ctx.getWebSockets("tx") : [...this.ctx.getWebSockets("client"), ...this.ctx.getWebSockets("manual")];
    if (connections.length >= 8) return json({ error: "Channel connection limit reached" }, 409);
    const pair = new WebSocketPair(), client = pair[0], server = pair[1];
    const region = role === "tx" && senderRegion(request);
    this.ctx.acceptWebSocket(server, region ? [role, region] : [role]);
    const member: Member = { role, session: hex(16), seq: 0, armed: false, window: Date.now(), count: 0, pending: [], warmUntil: 0 };
    server.serializeAttachment(member);
    this.send(server, { v: 1, type: "ready", session: member.session, now: Date.now(), receivers: this.receivers().length });
    this.presence();
    return new Response(null, { status: 101, webSocket: client, headers: cueProtocolHeaders(request) });
  }

  private send(ws: WebSocket, message: unknown): boolean {
    try { ws.send(JSON.stringify(message)); return true; }
    catch { try { ws.close(1011, "Connection unavailable"); } catch {} return false; }
  }
  listenerCount(): number { return this.proUntil > Date.now() ? this.receivers().length : 0; }
  async publishClicker(device: string, click: RoutedClick): Promise<boolean> {
    return this.dispatch(click, device);
  }
  private dispatch(click: RoutedClick, device?: string): boolean {
    if (this.proUntil <= Date.now() || Date.now() - click.sentAt >= TTL) return false;
    let sent = false;
    for (const ws of this.receivers()) {
      const member = ws.deserializeAttachment() as Member;
      member.pending = [...member.pending.slice(-31), click.id];
      member.routed = Object.fromEntries(Object.entries(member.routed ?? {}).filter(([id]) => member.pending.includes(id)));
      if (device) member.routed[click.id] = device;
      ws.serializeAttachment(member);
      sent = this.send(ws, { v: 1, type: "click", ...click, idempotencyKey: click.idempotencyKey ?? click.id, expiresAt: click.sentAt + TTL }) || sent;
    }
    return sent;
  }
  private integrationReplies = new Map<string, (status: string) => void>();

  async integrationCue(button: "previous" | "next", transmitterId: string, source: string, sentAt: number): Promise<string> {
    const id = hex(16) + ":1";
    if (!this.dispatch({ id, button, sentAt, transmitterId, transmitterName: "Clikka " + source })) return "rejected";
    // As for a WebSocket sender, report the first listener reply. Never retry on timeout.
    return new Promise(resolve => {
      const finish = (status: string) => {
        clearTimeout(timer);
        this.integrationReplies.delete(id);
        resolve(status);
      };
      const timer = setTimeout(() => finish("unknown"), Math.max(1, sentAt + TTL - Date.now()));
      this.integrationReplies.set(id, finish);
    });
  }

  private receivers(): WebSocket[] {
    return [...this.ctx.getWebSockets("client"), ...this.ctx.getWebSockets("manual")].filter(ws => ws.deserializeAttachment()?.armed);
  }
  private updateWarmth(): void {
    const until = Math.max(0, ...this.ctx.getWebSockets("tx").map(ws => (ws.deserializeAttachment() as Member).warmUntil));
    if (this.warm) clearTimeout(this.warm);
    this.warm = undefined;
    // A timer keeps the room awake for ten minutes after a real click, never an arm or heartbeat.
    if (until > Date.now()) this.warm = setTimeout(() => { this.warm = undefined; }, until - Date.now());
  }
  private presence(): void {
    const receivers = this.receivers().length;
    for (const ws of this.ctx.getWebSockets("tx")) this.send(ws, { v: 1, type: "presence", receivers });
    this.updateWarmth();
    this.ctx.waitUntil((async () => {
      const name = await this.ctx.storage.get<string>("roomId");
      if (!name) return;
      const routes = await this.env.DB.prepare("SELECT clicker_id FROM clicker_routes WHERE room_id = ?").bind(name).all<{ clicker_id: string }>();
      await Promise.all(routes.results.map(r => this.env.CLICKERS.get(this.env.CLICKERS.idFromName(r.clicker_id)).refresh(r.clicker_id)));
    })());
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (this.proUntil <= Date.now()) { ws.close(1008, "Clikka Pro access ended"); return; }
    const member = ws.deserializeAttachment() as Member | undefined;
    if (!member || typeof message !== "string" || message.length > 512) { ws.close(1008, "Invalid message"); return; }
    const now = Date.now();
    if (now - member.window >= 1000) { member.window = now; member.count = 0; }
    if (++member.count > 40) { ws.close(1008, "Rate exceeded"); return; }
    ws.serializeAttachment(member);
    let m: Record<string, unknown>;
    try { m = JSON.parse(message); } catch { ws.close(1008, "Invalid JSON"); return; }
    if (!m || typeof m !== "object" || Array.isArray(m) || m.v !== 1) { ws.close(1008, "Invalid protocol"); return; }
    if (m.type === "sync" && Number.isSafeInteger(m.nonce)) {
      const identity = deviceIdentity(m);
      if (member.role === "tx" && identity) {
        member.identity = identity;
        ws.serializeAttachment(member);
      }
      this.send(ws, { v: 1, type: "sync", nonce: m.nonce, now }); return;
    }
    if (member.role !== "tx" && m.type === "arm" && typeof m.armed === "boolean") {
      member.armed = m.armed; member.pending = []; member.routed = {};
      ws.serializeAttachment(member); this.presence();
      this.send(ws, { v: 1, type: "armed", armed: member.armed }); return;
    }
    if (member.role !== "tx" && m.type === "ack" && typeof m.id === "string" &&
        ["submitted", "rejected", "unknown"].includes(String(m.status))) {
      if (!member.pending.includes(m.id)) return;
      member.pending = member.pending.filter(id => id !== m.id); ws.serializeAttachment(member);
      const reply = this.integrationReplies.get(m.id);
      if (reply) { reply(String(m.status)); return; }
      const device = member.routed?.[m.id];
      if (device) {
        delete member.routed![m.id]; ws.serializeAttachment(member);
        this.ctx.waitUntil(this.env.CLICKERS.get(this.env.CLICKERS.idFromName(device)).result(m.id, String(m.status), this.owner));
        return;
      }
      for (const tx of this.ctx.getWebSockets("tx")) {
        const publisher = tx.deserializeAttachment() as Member;
        if (!m.id.startsWith(publisher.session + ":")) continue;
        this.send(tx, { v: 1, type: "result", id: m.id, status: m.status });
        if (m.status === "submitted" && !this.reported.has(m.id)) {
          this.reported.add(m.id);
          if (this.reported.size > 256) this.reported.delete(this.reported.values().next().value!);
          const region = this.ctx.getTags(tx).find(tag => tag !== "tx");
          reportActivity(this.ctx, this.env, region, this.owner);
        }
      }
      return;
    }
    const transportId = `${member.session}:${m.seq}`;
    const idempotencyKey = m.idempotencyKey === undefined ? transportId : m.idempotencyKey;
    if (member.role !== "tx" || m.type !== "click" ||
        (idempotencyKey !== transportId && !validIdempotencyKey(idempotencyKey, m.transmitterId)) ||
        !Number.isSafeInteger(m.seq) || Number(m.seq) <= member.seq || Number(m.seq) > 0xffffffff ||
        (m.button !== "previous" && m.button !== "next") || !Number.isSafeInteger(m.sentAt) ||
        (m.transmitterId !== undefined && !validTransmitterId(m.transmitterId)) ||
        (m.transmitterName !== undefined && !validTransmitterName(m.transmitterName))) {
      ws.close(1008, "Invalid click"); return;
    }
    member.seq = Number(m.seq);
    ws.serializeAttachment(member);
    const id = transportId, sentAt = Number(m.sentAt);
    if (sentAt > now + 100 || now - sentAt >= TTL) {
      this.send(ws, { v: 1, type: "result", id, status: "rejected" }); return;
    }
    member.warmUntil = now + 10 * 60 * 1000;
    ws.serializeAttachment(member); this.updateWarmth();
    let sent = false;
    for (const receiver of this.receivers()) {
      const target = receiver.deserializeAttachment() as Member;
      target.pending = [...target.pending.slice(-31), id]; receiver.serializeAttachment(target);
      sent = this.send(receiver, { v: 1, type: "click", id, idempotencyKey, transmitterId: m.transmitterId ?? member.identity?.transmitterId, transmitterName: m.transmitterName ?? member.identity?.transmitterName, button: m.button, sentAt, expiresAt: sentAt + TTL }) || sent;
    }
    // Never queue clicks for an offline or paused receiver.
    if (!sent) this.send(ws, { v: 1, type: "result", id, status: "rejected" });
  }

  webSocketClose(ws: WebSocket, code: number): void {
    const member = ws.deserializeAttachment() as Member;
    if (member) { member.armed = false; ws.serializeAttachment(member); }
    try { ws.close(code === 1005 ? 1000 : code); } catch {}
    this.presence();
  }
  webSocketError(ws: WebSocket): void { this.webSocketClose(ws, 1011); }
}
