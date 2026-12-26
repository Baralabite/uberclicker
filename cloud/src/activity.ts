import { DurableObject } from "cloudflare:workers";
import { hash } from "./accounts";
import type { Env } from "./index";

const regions = ["AF", "AS", "EU", "NA", "OC", "SA"];
const minute = 60_000, day = 1440 * minute;

// Rows are 1.25 degrees high. Use the widest parallel in each row so even
// the widest cell is at most 1.25 equatorial degrees across (~139 km).
function columns(row: number) {
  const edge = (Math.abs(row - 71.5) - .5) * 1.25;
  return Math.ceil(288 * Math.cos(edge * Math.PI / 180));
}

export function validRegion(area: string) {
  const [code, row, col] = area.split(":");
  if (!regions.includes(code)) return false;
  if (area === code) return true;
  return /^[A-Z]{2}:(0|[1-9]\d{0,2}):(0|[1-9]\d{0,2})$/.test(area)
    && Number(row) < 144 && Number(col) < columns(Number(row));
}

export function senderRegion(request: Request) {
  const code = request.cf?.continent;
  if (typeof code !== "string" || !regions.includes(code)) return;
  // Only trusted Cloudflare connection metadata. Discard the coordinates
  // before tagging the socket or sending anything to the globe.
  const latitude = request.cf?.latitude, longitude = request.cf?.longitude;
  if (typeof latitude !== "string" || typeof longitude !== "string" ||
      !latitude.trim() || !longitude.trim()) return code;
  const lat = Number(latitude), lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 ||
      Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return code;
  const row = Math.min(143, Math.floor((lat + 90) / 1.25));
  const col = Math.floor(((lon + 180) % 360) * columns(row) / 360);
  return [code, row, col].join(":");
}

// Only after the result has been sent. Never wait for reporting on the relay.
export function reportActivity(ctx: Pick<ExecutionContext, "waitUntil">, env: Env, region?: string, owner?: string) {
  if (!region || !validRegion(region) || !owner) return;
  ctx.waitUntil(hash(`globe:${env.BETTER_AUTH_SECRET}:${owner}`)
    .then(key => env.ACTIVITY.getByName("world").record(region, key))
    .catch(() => { /* Best effort. Never log or retry individual activity. */ }));
}

// Read earlier deployments' qualified dots, never their suppressed group slots.
type Stored = number | number[] | { dots: number[] };
type RecentUser = { key: string; at: number };
function latest(stored?: Stored) {
  if (typeof stored === "number") return stored;
  return (Array.isArray(stored) ? stored : stored?.dots)?.at(-1);
}

export class GlobeActivity extends DurableObject<Env> {
  async fetch(request: Request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify(this.snapshot()));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket) { ws.close(1008, "Read-only feed"); }
  webSocketClose(ws: WebSocket) { try { ws.close(); } catch {} }
  webSocketError(ws: WebSocket) { this.webSocketClose(ws); }

  private broadcast(data: object) {
    const text = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(text); } catch { this.webSocketClose(ws); }
    }
  }

  private recentUsers(now: number) {
    const users = this.ctx.storage.kv.get<RecentUser[]>("recentUsers") ?? [];
    return users.filter(user => user.at + day > now);
  }

  async record(region: string, key: string) {
    if (!validRegion(region)) return;
    const now = Date.now(), bucket = Math.floor(now / minute) * minute;
    const { storage } = this.ctx;
    // Only the three most recently active accounts can affect the threshold.
    let users = this.recentUsers(now);
    if (!users.some(user => user.key === key && user.at === bucket)) {
      users = [{ key, at: bucket }, ...users.filter(user => user.key !== key)].slice(0, 3);
      storage.kv.put("recentUsers", users);
    }
    const ping = region.slice(0, 2);
    const showGlobe = users.length >= 3;
    this.broadcast(region === ping ? { ping, showGlobe } : { ping, area: region, showGlobe });
    if (latest(storage.kv.get<Stored>(region)) === bucket) return;
    storage.kv.put(region, bucket);
    if (await storage.getAlarm() === null) await storage.setAlarm(bucket + day);
  }

  snapshot() {
    const now = Date.now();
    const areas: string[] = [];
    const continents = new Set<string>();
    for (const [region, stored] of this.ctx.storage.kv.list<Stored>()) {
      if (!validRegion(region)) continue;
      const at = latest(stored);
      if (at === undefined || at + day <= now) continue;
      continents.add(region.slice(0, 2));
      if (region.length > 2) areas.push(region);
    }
    // Existing tabs understand the continent list. No replay on reconnect.
    const active = regions.filter(code => continents.has(code));
    const showGlobe = this.recentUsers(now).length >= 3;
    return { window: Math.floor(now / minute), active, pings: [], showGlobe, ...(areas.length ? { areas } : {}) };
  }

  async alarm() {
    const now = Date.now();
    const { storage } = this.ctx;
    let next = Infinity;
    for (const [region, stored] of [...storage.kv.list<Stored>()]) {
      if (region === "recentUsers") continue;
      const at = latest(stored);
      if (at === undefined || at + day <= now) storage.kv.delete(region);
      else {
        if (typeof stored !== "number") storage.kv.put(region, at);
        next = Math.min(next, at + day);
      }
    }
    const users = this.recentUsers(now);
    if (users.length) {
      storage.kv.put("recentUsers", users);
      next = Math.min(next, users.at(-1)!.at + day);
    } else storage.kv.delete("recentUsers");
    this.broadcast(this.snapshot());
    if (Number.isFinite(next)) await storage.setAlarm(next);
  }
}

export async function publicActivity(env: Env) {
  const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
  try {
    return Response.json(await env.ACTIVITY.getByName("world").snapshot(), { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
