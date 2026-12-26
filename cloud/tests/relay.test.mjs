import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import WebSocket from "ws";

let processHandle, temporary;
let port, api, cookie;
const sockets = [];
before(async () => {
  const probe = createServer(); await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
  port = probe.address().port; await new Promise(resolve => probe.close(resolve)); api = `http://127.0.0.1:${port}`;
  temporary = await mkdtemp(join(tmpdir(), "clikka-relay-"));
  execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "migrations", "apply", "DB", "--local", "--persist-to", temporary], { stdio: "pipe" });
  const config = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
  config.main = join(process.cwd(), "src/index.ts");
  config.routes = []; config.vars.APP_ORIGIN = api; config.vars.EMAIL_ENABLED = "true";
  config.vars.BETTER_AUTH_SECRET = "local-test-only-secret-not-for-production-123456";
  config.vars.STRIPE_WEBHOOK_SECRET = "whsec_localtest"; config.vars.STRIPE_SECRET_KEY = "sk_test_local";
  // The relay suite shares one local client IP across many account mutations.
  config.ratelimits.forEach(r => { r.simple.limit = r.name === "AUTH_LIMIT" ? 200 : 100; });
  await writeFile(join(temporary, "wrangler.json"), JSON.stringify(config));
  processHandle = spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "dev", "--local", "--port", String(port), "--show-interactive-dev-session=false", "--persist-to", temporary, "--config", join(temporary, "wrangler.json")], { env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  processHandle.stdout.on("data", b => { output += b; }); processHandle.stderr.on("data", b => { output += b; });
  const start = Date.now();
  while (Date.now() - start < 20000) {
    try { if ((await (await fetch(`${api}/health`)).json()).service === "clikka-cloud") break; } catch {}
    if (processHandle.exitCode !== null) throw Error(output);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (Date.now() - start >= 20000) throw Error(`Local relay did not start: ${output}`);
  const signup = await post("/api/auth/sign-up/email", { name: "Relay Test", email: "relay@example.com", password: "Local-test-password-123!" });
  assert.equal(signup.status, 200, await signup.text());
  sql("UPDATE user SET emailVerified = 1 WHERE email = 'relay@example.com'");
  const login = await post("/api/auth/sign-in/email", { email: "relay@example.com", password: "Local-test-password-123!" });
  assert.equal(login.status, 200, await login.clone().text());
  cookie = login.headers.getSetCookie().map(s => s.split(";")[0]).join("; ");
  assert.ok(cookie.includes("session_token"));
});
after(async () => {
  for (const ws of sockets) ws.terminate();
  if (processHandle && processHandle.exitCode === null) {
    const stopped = new Promise(resolve => processHandle.once("exit", resolve));
    processHandle.kill("SIGTERM"); await stopped;
  }
  if (temporary) await rm(temporary, { recursive: true, force: true });
});
function sql(command) {
  return execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "--local", "--persist-to", temporary, "--command", command], { stdio: "pipe" });
}
async function post(path, body, session = cookie, origin = api) {
  return fetch(`${api}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...(session ? { Cookie: session } : {}) }, body: JSON.stringify(body) });
}
function capacity(extra) {
  sql(`DELETE FROM channel_capacity; INSERT INTO channel_capacity SELECT id, ${Date.now() + 3600000},
    (SELECT COUNT(*) FROM rooms WHERE rooms.user_id = user.id AND revoked = 0) + ${extra}
    FROM user WHERE email = 'relay@example.com'`);
}
async function room(active = true) {
  capacity(1);
  const response = await post("/v1/rooms", { name: "Test destination" }); assert.equal(response.status, 201, await response.clone().text());
  if (!active) capacity(-1);
  return response.json();
}
async function connect(c, role, token = role === "tx" ? c.txToken : c.clientToken) {
  const ws = new WebSocket(`${api.replace("http", "ws")}/v1/rooms/${c.room}/${role}`, { headers: role === "manual" ? {} : { Authorization: `Bearer ${token}` } });
  sockets.push(ws);
  const messages = [], waiters = [];
  ws.on("message", bytes => {
    const text = String(bytes), m = text === "pong" ? { type: "pong" } : JSON.parse(text);
    const at = waiters.findIndex(w => w.type === m.type);
    if (at === -1) messages.push(m); else { const w = waiters.splice(at, 1)[0]; clearTimeout(w.timer); w.resolve(m); }
  });
  const next = (type, timeout = 2000) => {
    const at = messages.findIndex(m => m.type === type);
    if (at !== -1) return Promise.resolve(messages.splice(at, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { type, resolve, timer: setTimeout(() => { const at = waiters.indexOf(w); if (at >= 0) waiters.splice(at, 1); reject(Error(`Missing ${type}`)); }, timeout) };
      waiters.push(w);
    });
  };
  await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
  return { ws, next, send: m => ws.send(JSON.stringify({ v: 1, ...m })), ready: await next("ready") };
}

async function expectUnlinked(device) {
  const ws = new WebSocket(`${api.replace("http", "ws")}/v1/rooms/${device.room}/tx`, ["clikka.v1", `auth.${device.token}`]);
  sockets.push(ws);
  const messages = [];
  ws.on("message", bytes => messages.push(String(bytes)));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.terminate(); reject(Error("Missing unlink notification")); }, 2000);
    ws.once("error", error => { clearTimeout(timer); reject(error); });
    ws.once("close", (code, reason) => {
      clearTimeout(timer);
      try {
        assert.equal(ws.protocol, "clikka.v1");
        assert.equal(code, 1008); assert.equal(String(reason), "Clicker unlinked");
        assert.deepEqual(messages, []); // Revoked credentials never receive a usable session.
        resolve();
      } catch (error) { reject(error); }
    });
  });
}

test("new accounts can use one trial channel without Stripe until the signup trial expires", { timeout: 20000 }, async () => {
  const account = async () => (await (await fetch(`${api}/api/account`, { headers: { Cookie: cookie } })).json());
  const initial = await account();
  assert.equal(initial.billing.channelLimit, 1);
  assert.equal(initial.billing.hasCustomer, false);
  assert.equal(initial.billing.status, "trialing");
  assert.equal(initial.billing.until, initial.billing.trialUntil);
  assert.equal(initial.pro, true);
  assert.ok(Math.abs(initial.billing.trialUntil - Date.now() - 30 * 86400000) < 30000);
  const attempts = await Promise.all([1, 2].map(() => post("/v1/rooms", { name: "Trial channel" })));
  assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409]);
  const first = await attempts.find(r => r.status === 201).json();
  assert.equal((await account()).rooms.find(r => r.id === first.room).pro_until, initial.billing.trialUntil);
  assert.equal((await post(`/api/rooms/${first.room}/listener`, {})).status, 200);
  assert.equal((await post(`/api/rooms/${first.room}/revoke`, {})).status, 200);
  const replacement = await post("/v1/rooms", { name: "Replacement trial channel" });
  assert.equal(replacement.status, 201);
  const c = await replacement.json();
  assert.equal((await account()).rooms.find(r => r.id === c.room).pro_until, initial.billing.trialUntil);

  const expiry = Date.now() + 5000;
  sql(`UPDATE user SET createdAt = ${expiry - 30 * 86400000} WHERE email = 'relay@example.com'`);
  const receiver = await connect(c, "client");
  const closed = new Promise(resolve => receiver.ws.once("close", resolve));
  receiver.send({ type: "arm", armed: true }); await receiver.next("armed");
  assert.equal(await closed, 1008);
  const expired = await account();
  assert.equal(expired.billing.channelLimit, 0);
  assert.equal(expired.billing.trialUntil, expiry);
  assert.equal(expired.billing.status, "free");
  assert.equal(expired.pro, false);
  assert.equal((await post(`/api/rooms/${c.room}/listener`, {})).status, 402);
  assert.equal((await fetch(`${api}/v1/rooms/${c.room}/manual`)).status, 402);
  await assert.rejects(connect(c, "client"), /402/);
  assert.equal((await post(`/api/rooms/${c.room}/revoke`, {})).status, 200);
  assert.equal((await post("/v1/rooms", { name: "Expired trial" })).status, 409);
});

test("authenticated rooms relay fresh clicks once, acknowledge output, and never replay", async () => {
  const c = await room(); assert.match(c.txToken, /^[a-f0-9]{64}$/); assert.notEqual(c.txToken, c.clientToken);
  const receiver = await connect(c, "client"), tx = await connect(c, "tx");
  // An unarmed receiver never executes/receives a click.
  tx.send({ type: "click", seq: 1, button: "next", sentAt: Date.now() });
  assert.equal((await tx.next("result")).status, "rejected");
  receiver.send({ type: "arm", armed: true }); await receiver.next("armed");
  const remote = { transmitterId: "d".repeat(32), transmitterName: "Stage computer" };
  tx.send({ type: "sync", nonce: 1, ...remote }); await tx.next("sync");
  const stamp = Date.now(); tx.send({ type: "click", seq: 2, button: "next", sentAt: stamp });
  const click = await receiver.next("click");
  assert.equal(click.button, "next"); assert.equal(click.expiresAt, stamp + 750); assert.equal(click.id, `${tx.ready.session}:2`);
  assert.equal(click.transmitterId, remote.transmitterId); assert.equal(click.transmitterName, remote.transmitterName);
  receiver.send({ type: "ack", id: click.id, status: "submitted" });
  assert.equal((await tx.next("result")).status, "submitted");
  tx.send({ type: "click", seq: 3, button: "previous", sentAt: Date.now() - 1000 });
  assert.equal((await tx.next("result")).status, "rejected");
  tx.send({ type: "click", seq: 4, button: "next", sentAt: Date.now() + 5000 });
  assert.equal((await tx.next("result")).status, "rejected");
  receiver.ws.close(); await new Promise(resolve => receiver.ws.once("close", resolve));
  tx.send({ type: "click", seq: 5, button: "next", sentAt: Date.now() });
  assert.equal((await tx.next("result")).status, "rejected");
  const reconnected = await connect(c, "client"); reconnected.send({ type: "arm", armed: true }); await reconnected.next("armed");
  await assert.rejects(reconnected.next("click", 150), /Missing click/);
  tx.send({ type: "click", seq: 6, button: "previous", sentAt: Date.now() });
  assert.equal((await reconnected.next("click")).button, "previous");
  // Duplicate sequence numbers terminate the publisher instead of repeating a cue.
  const closed = new Promise(resolve => tx.ws.once("close", code => resolve(code)));
  tx.send({ type: "click", seq: 6, button: "previous", sentAt: Date.now() });
  assert.equal(await closed, 1008);
});

test("the public globe accepts no viewer submissions or replays", async () => {
  const response = await fetch(api + "/v1/activity?region=OC", { headers: { "CF-IPCountry": "AU" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const snapshot = await response.json();
  assert.ok(Number.isSafeInteger(snapshot.window));
  assert.deepEqual(snapshot.pings, []);
  assert.ok((snapshot.areas ?? []).every(code => /^[A-Z]{2}:\d{1,3}:\d{1,3}$/.test(code)));
  assert.equal(snapshot.showGlobe, false);
  assert.deepEqual(Object.keys(snapshot).sort(), snapshot.areas ? ["active", "areas", "pings", "showGlobe", "window"] : ["active", "pings", "showGlobe", "window"]);
  assert.ok(snapshot.active.every(code => ["OC", "AF", "NA", "SA", "EU", "AS"].includes(code)));
  const viewer = new WebSocket(api.replace("http", "ws") + "/v1/activity/live");
  sockets.push(viewer);
  const first = await new Promise((resolve, reject) => {
    viewer.once("message", bytes => resolve(JSON.parse(String(bytes))));
    viewer.once("error", reject);
  });
  assert.deepEqual(first.active, snapshot.active);
  assert.deepEqual(first.pings, []);
  const closed = new Promise(resolve => viewer.once("close", resolve));
  viewer.send(JSON.stringify({ ping: "OC" }));
  assert.equal(await closed, 1008);
  assert.equal((await post("/v1/activity", { region: "OC", slot: 1 })).status, 404);
});

test("publisher credentials cannot receive clicks; rooms stay isolated", async () => {
  const a = await room(), b = await room();
  async function denied(id, role, token) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${api.replace("http", "ws")}/v1/rooms/${id}/${role}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      sockets.push(ws); ws.on("error", () => {});
      const timer = setTimeout(() => { ws.terminate(); reject(Error("Authentication check timed out")); }, 2000);
      ws.once("unexpected-response", (_, response) => { clearTimeout(timer); response.resume(); ws.terminate(); resolve(response.statusCode); });
      ws.once("open", () => { clearTimeout(timer); ws.terminate(); reject(Error("Unauthorized connection accepted")); });
    });
  }
  for (const [id, role, token] of [[a.room, "client", a.txToken], [a.room, "tx", a.clientToken], [b.room, "tx", a.txToken]]) {
    assert.equal(await denied(id, role, token), 401);
  }
  assert.equal(await denied(a.room, "tx"), 401);
});

test("clock sync and heartbeat work after an idle hibernation interval", { timeout: 20000 }, async () => {
  const c = await room(), tx = await connect(c, "tx");
  await new Promise(resolve => setTimeout(resolve, 12000));
  tx.ws.send("ping"); await tx.next("pong");
  tx.send({ type: "sync", nonce: 42 });
  const sync = await tx.next("sync"); assert.equal(sync.nonce, 42); assert.ok(Math.abs(sync.now - Date.now()) < 1000);
});


test("accounts reject anonymous and cross-origin creation and enforce the account channel limit", async () => {
  assert.equal((await post("/v1/rooms", { name: "Anonymous" }, "")).status, 401);
  assert.equal((await post("/v1/rooms", { name: "CSRF" }, cookie, "https://evil.example")).status, 403);
  const response = await fetch(`${api}/api/account`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const account = await response.json(); assert.equal(account.user.email, "relay@example.com");
  assert.equal(account.billing.hasCustomer, false);
  assert.ok(account.rooms.length > 0); assert.equal(JSON.stringify(account).includes("txToken"), false);
  capacity(1);
  const attempts = await Promise.all([1, 2].map(() => post("/v1/rooms", { name: "Last slot" })));
  assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409]);
  const c = await room(false);
  const after = await (await fetch(`${api}/api/account`, { headers: { Cookie: cookie } })).json();
  assert.equal(after.rooms.filter(r => r.pro_until > Date.now()).length, after.billing.channelLimit);
  assert.equal(after.rooms.find(r => r.id === c.room).pro_until, 0);
  assert.equal((await post(`/api/rooms/${c.room}/listener`, {})).status, 402);
  await assert.rejects(connect(c, "client"), /402/);
  await assert.rejects(connect(c, "tx"), /402/);
  assert.equal((await post("/api/billing/webhook", {})).status, 400);
  const payload = JSON.stringify({ id: "evt_local", type: "invoice.paid", data: { object: { customer: "cus_unrelated" } } });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", "whsec_localtest").update(`${timestamp}.${payload}`).digest("hex");
  const signed = await fetch(`${api}/api/billing/webhook`, { method: "POST", body: payload, headers: { "stripe-signature": `t=${timestamp},v1=${signature}` } });
  assert.equal(signed.status, 200, await signed.text());
});

test("legacy browser protocol auth supports multiple channel listeners and revocation", async () => {
  const c = await room();
  const receiver = await connect(c, "client"), tx = await connect(c, "tx");
  receiver.send({ type: "arm", armed: true }); await receiver.next("armed");
  const second = await connect(c, "client");
  second.send({ type: "arm", armed: true }); await second.next("armed");
  const browser = new WebSocket(`${api.replace("http", "ws")}/v1/rooms/${c.room}/tx`, ["uberclicker.v1", `auth.${c.txToken}`]);
  sockets.push(browser);
  const ready = await new Promise((resolve, reject) => { browser.once("error", reject); browser.once("message", data => resolve(JSON.parse(String(data)))); });
  assert.equal(browser.protocol, "uberclicker.v1"); assert.notEqual(ready.session, tx.ready.session);
  browser.send(JSON.stringify({ v: 1, type: "click", seq: 1, button: "next", sentAt: Date.now() }));
  assert.equal((await receiver.next("click")).id, `${ready.session}:1`);
  assert.equal((await second.next("click")).id, `${ready.session}:1`);
  const listenerClosed = new Promise(resolve => second.ws.once("close", resolve));
  const closed = new Promise(resolve => browser.once("close", resolve));
  assert.equal((await post(`/api/rooms/${c.room}/revoke`, {})).status, 200);
  assert.equal(await closed, 1008);
  assert.equal(await listenerClosed, 1008);
  await assert.rejects(connect(c, "tx"), /402/);
});


test("channels broadcast to enabled listeners, isolate acknowledgements, and cap connections", async () => {
  const c = await room(), tx = await connect(c, "tx"), listeners = [];
  for (let i = 0; i < 8; i++) listeners.push(await connect(c, "client"));
  await assert.rejects(connect(c, "client"), /409/);
  await assert.rejects(connect(c, "manual"), /409/);
  for (const listener of listeners.slice(0, 2)) {
    listener.send({ type: "arm", armed: true }); await listener.next("armed");
  }
  tx.send({ type: "click", seq: 1, button: "next", sentAt: Date.now() });
  const first = await listeners[0].next("click"), second = await listeners[1].next("click");
  assert.equal(first.id, second.id);
  listeners[0].send({ type: "ack", id: first.id, status: "submitted" });
  assert.equal((await tx.next("result")).status, "submitted");
  listeners[1].send({ type: "ack", id: second.id, status: "rejected" });
  assert.equal((await tx.next("result")).status, "rejected");
  listeners[0].send({ type: "ack", id: first.id, status: "submitted" });
  await assert.rejects(tx.next("result", 150), /Missing result/);
  await assert.rejects(listeners[2].next("click", 150), /Missing click/);
  listeners[0].send({ type: "arm", armed: false }); await listeners[0].next("armed");
  tx.send({ type: "click", seq: 2, button: "previous", sentAt: Date.now() });
  assert.equal((await listeners[1].next("click")).button, "previous");
  await assert.rejects(listeners[0].next("click", 150), /Missing click/);
});


test("one-time device linking supports one or many account-owned channels without replay", { timeout: 20000 }, async () => {
  const first = await room(), second = await room();
  const registered = await post("/v1/clickers", { name: "M5 test" }, "");
  assert.equal(registered.status, 201);
  const device = await registered.json();
  const clicker = await connect(device, "tx", device.token);
  const pairing = await clicker.next("pairing");
  assert.match(pairing.code, /^[A-Z2-9]{8}$/);
  assert.equal(JSON.stringify(pairing).includes(device.token), false);
  assert.equal((await post("/api/clickers/link", { code: pairing.code }, "")).status, 401);
  assert.equal((await post("/api/clickers/link", { code: pairing.code })).status, 200);
  await clicker.next("linked");
  assert.equal((await post("/api/clickers/link", { code: pairing.code })).status, 400);
  const account = await (await fetch(`${api}/api/account`, { headers: { Cookie: cookie } })).json();
  assert.ok(account.devices.some(d => d.id === device.room));
  assert.equal(account.devices.find(d => d.id === device.room).paused, false);
  assert.equal(account.devices.find(d => d.id === device.room).transmitterId, device.room);
  assert.equal(JSON.stringify(account).includes(device.token), false);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [first.room, second.room] }] })).status, 200);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: ["f".repeat(32)] }] })).status, 403);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [first.room, first.room] }] })).status, 400);
  assert.equal((await post("/v1/clickers", { name: "Collision", id: first.room, token: "a".repeat(64) })).status, 403);
  const a = await connect(first, "manual"), b = await connect(second, "client");
  for (const receiver of [a,b]) { receiver.send({ type: "arm", armed: true }); await receiver.next("armed"); }
  const idempotencyKey = "aabbccddeeff:83af291b:00000412";
  clicker.send({ type: "click", seq: 1, button: "next", sentAt: Date.now(), transmitterId: "aabbccddeeff", idempotencyKey });
  const ca = await a.next("click"), cb = await b.next("click");
  assert.equal(ca.idempotencyKey, idempotencyKey);
  assert.equal(cb.idempotencyKey, idempotencyKey);
  assert.equal(ca.id, `${clicker.ready.session}:1`);
  assert.equal(ca.id, cb.id); assert.equal(ca.transmitterId, "aabbccddeeff");
  assert.equal(ca.transmitterName, "M5 test"); assert.equal(cb.transmitterName, "M5 test");
  a.send({ type: "ack", id: ca.id, status: "submitted" });
  assert.equal((await clicker.next("result")).status, "submitted");
  const pausePath = `/api/clickers/${device.room}/pause`;
  assert.equal((await post(pausePath, { paused: "true" })).status, 400);
  assert.equal((await post(pausePath, { paused: true }, "")).status, 401);
  assert.equal((await post(pausePath, { paused: true })).status, 200);
  assert.equal((await post(pausePath, { paused: true })).status, 200);
  const paused = (await (await fetch(`${api}/api/account`, { headers: { Cookie: cookie } })).json()).devices.find(d => d.id === device.room);
  assert.equal(paused.paused, true);
  assert.deepEqual(paused.channels.sort(), [first.room, second.room].sort());
  clicker.send({ type: "click", seq: 2, button: "next", sentAt: Date.now() });
  assert.equal((await clicker.next("result")).status, "rejected");
  await Promise.all([a, b].map(listener => assert.rejects(listener.next("click", 150), /Missing click/)));
  assert.equal((await post(pausePath, { paused: false })).status, 200);
  clicker.send({ type: "click", seq: 3, button: "next", sentAt: Date.now() });
  const resumed = await Promise.all([a, b].map(listener => listener.next("click")));
  assert.equal(resumed[0].id, resumed[1].id);
  assert.equal((await (await fetch(`${api}/api/account`, { headers: { Cookie: cookie } })).json()).devices.find(d => d.id === device.room).paused, false);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [second.room] }] })).status, 200);
  clicker.send({ type: "click", seq: 4, button: "previous", sentAt: Date.now() });
  assert.equal((await b.next("click")).button, "previous");
  await assert.rejects(a.next("click", 150), /Missing click/);
  clicker.send({ type: "click", seq: 5, button: "next", sentAt: Date.now()-1000 });
  assert.equal((await clicker.next("result")).status, "rejected");
  await assert.rejects(b.next("click", 150), /Missing click/);
  const stopped = new Promise(resolve => clicker.ws.once("close", resolve));
  assert.equal((await post(`/api/clickers/${device.room}/unlink`, {})).status, 200);
  assert.equal(await stopped, 1008);
  await expectUnlinked(device);
  await assert.rejects(connect(device, "tx", "f".repeat(64)), /401/);
});

test("linked clickers report battery without delivering cues and retain their last reading", async () => {
  const transmitterId = "abcdef123456";
  const device = await (await post("/v1/clickers", { name: "Battery telemetry", transmitterId }, "")).json();
  let clicker = await connect(device, "tx", device.token);
  assert.equal(clicker.ready.batteryTelemetry, true);
  const pairing = await clicker.next("pairing");
  assert.equal((await post("/api/clickers/link", { code: pairing.code })).status, 200);
  await clicker.next("linked");
  const battery = async () => {
    const response = await fetch(`${api}/api/account`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    return (await response.json()).devices.find(d => d.id === device.room).batteryPercent;
  };
  let nonce = 0;
  const report = async percent => {
    clicker.send({ type: "battery", batteryPercent: percent });
    clicker.send({ type: "sync", nonce: ++nonce });
    assert.equal((await clicker.next("sync")).nonce, nonce);
  };
  assert.equal(await battery(), null);
  const channel = await room();
  const otherChannel = await room();
  const { clientToken } = await (await post(`/api/rooms/${channel.room}/listener`, {})).json();
  const { clientToken: otherToken } = await (await post(`/api/rooms/${otherChannel.room}/listener`, {})).json();
  const fetchBatteries = (roomId, authorization) => fetch(`${api}/v1/rooms/${roomId}/batteries`, {
    headers: authorization ? { Authorization: authorization } : {},
  });
  const readings = async (roomId = channel.room, token = clientToken) => {
    const response = await fetchBatteries(roomId, `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const data = await response.json();
    assert.equal(data.room, roomId);
    assert.equal(data.v, 1);
    return data.devices;
  };
  for (const authorization of [undefined, clientToken, `Bearer ${channel.txToken}`, `Bearer ${otherToken}`]) {
    assert.equal((await fetchBatteries(channel.room, authorization)).status, 401);
  }
  assert.deepEqual(await readings(), []);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [channel.room] }] })).status, 200);
  const expected = batteryPercent => [{ id: device.room, transmitterId, name: "Battery telemetry", batteryPercent }];
  assert.deepEqual(await readings(), expected(null));
  assert.deepEqual(await readings(otherChannel.room, otherToken), []);
  const listener = await connect(channel, "client");
  listener.send({ type: "arm", armed: true }); await listener.next("armed");
  await report(100);
  assert.equal(await battery(), 100);
  assert.deepEqual(await readings(), expected(100));
  await report(0);
  assert.equal(await battery(), 0);
  assert.deepEqual(await readings(), expected(0));
  await assert.rejects(listener.next("click", 150), /Missing click/);
  const closed = new Promise(resolve => clicker.ws.once("close", resolve));
  clicker.ws.close(); await closed;
  assert.equal(await battery(), 0);
  assert.deepEqual(await readings(), expected(0));
  clicker = await connect(device, "tx", device.token);
  assert.equal(await battery(), 0);
  await report(null);
  assert.equal(await battery(), null);
  assert.deepEqual(await readings(), expected(null));
  await report(42);
  const invalid = new Promise(resolve => clicker.ws.once("close", resolve));
  clicker.send({ type: "battery", batteryPercent: 101 });
  assert.equal(await invalid, 1008);
  assert.equal(await battery(), 42);
  assert.deepEqual(await readings(), expected(42));
  assert.equal((await post(`/api/clickers/${device.room}/pause`, { paused: true })).status, 200);
  assert.deepEqual(await readings(), expected(42));
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [otherChannel.room] }] })).status, 200);
  assert.deepEqual(await readings(), []);
  assert.deepEqual(await readings(otherChannel.room, otherToken), expected(42));
});

test("an authenticated clicker reconnect replaces a stale socket and issues a new pairing code", async () => {
  const device = await (await post("/v1/clickers", { name: "Reconnecting hardware" }, "")).json();
  const first = await connect(device, "tx", device.token);
  const oldCode = (await first.next("pairing")).code;
  await assert.rejects(connect(device, "tx", "f".repeat(64)), /401/);
  assert.equal(first.ws.readyState, WebSocket.OPEN);
  const closed = new Promise(resolve => first.ws.once("close", resolve));
  const next = await connect(device, "tx", device.token);
  const newCode = (await next.next("pairing")).code;
  assert.notEqual(next.ready.session, first.ready.session);
  assert.notEqual(newCode, oldCode);
  assert.equal(await closed, 1000);
  assert.equal((await post("/api/clickers/link", { code: oldCode })).status, 400);
  assert.equal((await post("/api/clickers/link", { code: newCode })).status, 200);
  await next.next("linked");
});

test("a linked TX can reboot while Clikka Desktop stays armed and restart at sequence one", { timeout: 15000 }, async () => {
  const channel = await room();
  const device = await (await post("/v1/clickers", { name: "M5" }, "")).json();
  const first = await connect(device, "tx", device.token);
  const { code } = await first.next("pairing");
  assert.equal((await post("/api/clickers/link", { code })).status, 200);
  await first.next("linked");
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [channel.room] }] })).status, 200);
  const companion = await connect(channel, "client");
  companion.send({ type: "arm", armed: true });
  await companion.next("armed");
  first.send({ type: "click", seq: 1, button: "next", sentAt: Date.now() });
  const before = await companion.next("click");
  assert.equal(before.id, `${first.ready.session}:1`);

  // Power loss leaves the old socket and an outstanding acknowledgement behind.
  const registered = await post("/v1/clickers", { name: "M5", id: device.room, token: device.token }, "");
  assert.equal(registered.status, 200);
  const rebooted = await connect(device, "tx", device.token);
  assert.notEqual(rebooted.ready.session, first.ready.session);
  assert.equal((await rebooted.next("linked")).channelCount, 1);
  assert.equal((await rebooted.next("presence")).receivers, 1);
  rebooted.send({ type: "sync", nonce: 42 });
  assert.equal((await rebooted.next("sync")).nonce, 42);
  rebooted.send({ type: "click", seq: 1, button: "previous", sentAt: Date.now() });
  const after = await companion.next("click");
  assert.equal(after.id, `${rebooted.ready.session}:1`);
  assert.equal(after.button, "previous");
  companion.send({ type: "ack", id: before.id, status: "rejected" });
  companion.send({ type: "ack", id: after.id, status: "submitted" });
  const result = await rebooted.next("result");
  assert.equal(result.id, after.id);
  assert.equal(result.status, "submitted");
  await assert.rejects(rebooted.next("result", 150), /Missing result/);
  await assert.rejects(companion.next("click", 150), /Missing click/);
});

test("a phone unlinked while offline receives the recovery signal on its next connection", async () => {
  const device = await (await post("/v1/clickers", { name: "Offline phone" }, "")).json();
  const phone = await connect(device, "tx", device.token);
  const pairing = await phone.next("pairing");
  assert.equal((await post("/api/clickers/link", { code: pairing.code })).status, 200);
  await phone.next("linked");
  const closed = new Promise(resolve => phone.ws.once("close", resolve));
  phone.ws.close(); await closed;
  assert.equal((await post(`/api/clickers/${device.room}/unlink`, {})).status, 200);
  await expectUnlinked(device);
  assert.equal((await post("/v1/clickers", { name: "Offline phone", id: device.room, token: device.token }, "")).status, 403);
  const replacement = await (await post("/v1/clickers", { name: "Offline phone" }, "")).json();
  assert.notEqual(replacement.room, device.room);
  const reconnected = await connect(replacement, "tx", replacement.token);
  assert.match((await reconnected.next("pairing")).code, /^[A-Z2-9]{8}$/);
});

test("a reusable phone pairing code connects multiple accounts and rolling keeps existing listeners", { timeout: 20000 }, async () => {
  const first = await room();
  const email = "other-listener@example.com", password = "Local-test-password-456!";
  assert.equal((await post("/api/auth/sign-up/email", { name: "Other listener", email, password }, "")).status, 200);
  sql(`UPDATE user SET emailVerified = 1 WHERE email = '${email}'; INSERT INTO channel_capacity SELECT id, ${Date.now() + 3600000}, 1 FROM user WHERE email = '${email}'`);
  const login = await post("/api/auth/sign-in/email", { email, password }, "");
  assert.equal(login.status, 200);
  const other = login.headers.getSetCookie().map(s => s.split(";")[0]).join("; ");
  const created = await post("/v1/rooms", { name: "Other listener channel" }, other);
  assert.equal(created.status, 201, await created.clone().text());
  const second = await created.json();

  const device = await (await post("/v1/clickers", { name: "Shared phone" }, "")).json();
  const pairingPath = `/v1/clickers/${device.room}/pairing`;
  const getCode = async (roll = false) => {
    const response = await post(pairingPath, { token: device.token, roll }, "");
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()).code;
  };
  assert.equal((await post(pairingPath, { token: "f".repeat(64), roll: true }, "")).status, 403);
  const initialCode = await getCode();
  const code = await getCode(true);
  assert.match(code, /^[A-Z2-9]{8}$/);
  assert.notEqual(code, initialCode);
  assert.equal((await post("/api/clickers/link", { code: initialCode })).status, 400);
  const clicker = await connect(device, "tx", device.token);
  assert.equal((await clicker.next("pairing")).code, code);
  assert.equal((await post("/api/clickers/link", { code })).status, 200);
  await clicker.next("linked");
  assert.equal((await post("/api/clickers/link", { code }, other)).status, 200);
  assert.equal(await getCode(), code);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [first.room] }] })).status, 200);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [first.room] }] }, other)).status, 403);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [second.room] }] }, other)).status, 200);
  for (const [session, roomId] of [[cookie, first.room], [other, second.room]]) {
    const account = await (await fetch(`${api}/api/account`, { headers: { Cookie: session } })).json();
    assert.deepEqual(account.devices.find(d => d.id === device.room).channels, [roomId]);
  }

  const listeners = await Promise.all([connect(first, "client"), connect(second, "client")]);
  for (const listener of listeners) { listener.send({ type: "arm", armed: true }); await listener.next("armed"); }
  const rolled = await getCode(true);
  assert.match(rolled, /^[A-Z2-9]{8}$/); assert.notEqual(rolled, code);
  assert.equal((await post("/api/clickers/link", { code }, other)).status, 400);
  assert.equal((await post("/api/clickers/link", { code: rolled }, "")).status, 401);
  assert.equal(await getCode(), rolled);

  const identity = { transmitterId: "e".repeat(32), transmitterName: "Phone at lectern" };
  clicker.send({ type: "sync", nonce: 1, ...identity }); await clicker.next("sync");
  clicker.send({ type: "click", seq: 1, button: "next", sentAt: Date.now() });
  const clicks = await Promise.all(listeners.map(listener => listener.next("click")));
  assert.equal(clicks[0].id, clicks[1].id);
  for (const click of clicks) {
    assert.equal(click.transmitterId, identity.transmitterId);
    assert.equal(click.transmitterName, identity.transmitterName);
  }
  listeners[0].send({ type: "ack", id: clicks[0].id, status: "submitted" });
  assert.equal((await clicker.next("result")).status, "submitted");
  assert.equal((await post(`/api/clickers/${device.room}/pause`, { paused: true }, other)).status, 200);
  for (const [session, paused] of [[cookie, false], [other, true]]) {
    const account = await (await fetch(`${api}/api/account`, { headers: { Cookie: session } })).json();
    const remote = account.devices.find(d => d.id === device.room);
    assert.equal(remote.paused, paused);
    assert.equal(remote.transmitterId, identity.transmitterId);
    assert.equal(remote.name, identity.transmitterName);
  }
  clicker.send({ type: "click", seq: 2, button: "next", sentAt: Date.now() });
  assert.equal((await listeners[0].next("click")).button, "next");
  await assert.rejects(listeners[1].next("click", 150), /Missing click/);
  assert.equal((await post(`/api/clickers/${device.room}/unlink`, {}, other)).status, 200);
  clicker.send({ type: "click", seq: 3, button: "previous", sentAt: Date.now() });
  assert.equal((await listeners[0].next("click")).button, "previous");
  await assert.rejects(listeners[1].next("click", 150), /Missing click/);
  assert.equal((await post("/api/clickers/link", { code: rolled }, other)).status, 200);
  const relinked = await (await fetch(`${api}/api/account`, { headers: { Cookie: other } })).json();
  assert.equal(relinked.devices.find(d => d.id === device.room).paused, false);
  assert.equal((await post(`/api/clickers/${device.room}/unlink`, {})).status, 200);
  assert.equal((await post(`/api/clickers/${device.room}/unlink`, {}, other)).status, 200);
  assert.equal((await clicker.next("pairing")).code, rolled);
  const closed = new Promise(resolve => clicker.ws.once("close", resolve));
  clicker.ws.close(); await closed;
  const reconnected = await connect(device, "tx", device.token);
  assert.equal((await reconnected.next("pairing")).code, rolled);
  assert.equal(await getCode(), rolled);
});

test("expired linking codes and other accounts cannot claim or route a clicker", async () => {
  const response = await post("/v1/clickers", { name: "Expired link" }, "");
  const device = await response.json();
  const client = await connect(device, "tx", device.token), pairing = await client.next("pairing");
  sql(`UPDATE clickers SET pairing_expires = 0 WHERE id = '${device.room}'`);
  assert.equal((await post("/api/clickers/link", { code: pairing.code })).status, 400);
  assert.equal((await post("/api/clickers/routes", { routes: [{ id: device.room, channels: [] }] })).status, 403);
  assert.equal((await post(`/api/clickers/${device.room}/pause`, { paused: true })).status, 404);
  const wrong = await post("/v1/clickers", { name: "Replacement", id: device.room, token: "f".repeat(64) }, "");
  assert.equal(wrong.status, 403);
});

// Previously issued links can still finish registration until their original expiry.
function legacyInvite(room) {
  const id = crypto.randomUUID().replaceAll("-", ""), expires = Date.now() + 600000;
  const signature = createHmac("sha256", "local-test-only-secret-not-for-production-123456").update(`clicker-invite-v1:${id}.${expires}`).digest("hex");
  sql(`INSERT INTO clicker_invites (id, room_id, user_id, expires) SELECT '${id}', id, user_id, ${expires} FROM rooms WHERE id = '${room}'`);
  return `${id}.${expires}.${signature}`;
}

test("signed channel links authenticate, redeem once, and recover a lost response for the same clicker", { timeout: 20000 }, async () => {
  const channel = await room();
  assert.equal((await post(`/api/rooms/${channel.room}/clicker-link`, {}, "")).status, 401);
  assert.equal((await post(`/api/rooms/${channel.room}/clicker-link`, {})).status, 410);
  const invite = legacyInvite(channel.room);
  const device = { name: "Invited phone", id: crypto.randomUUID().replaceAll("-", ""), token: "e".repeat(64), invite };
  assert.equal((await post("/v1/clickers", { ...device, invite: invite.slice(0, -1) + (invite.endsWith("a") ? "b" : "a") }, "")).status, 400);
  const competitor = { ...device, id: crypto.randomUUID().replaceAll("-", ""), token: "f".repeat(64) };
  const responses = await Promise.all([post("/v1/clickers", device, ""), post("/v1/clickers", competitor, "")]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 400]);
  const winner = responses[0].status === 201 ? device : competitor;
  const registered = await (await post("/v1/clickers", winner, "")).json();
  assert.equal(registered.room, winner.id);
  assert.equal(registered.token, winner.token);
  assert.equal((await post("/v1/clickers", { ...winner, token: "a".repeat(64) }, "")).status, 400);
  const clicker = await connect(registered, "tx", registered.token);
  assert.equal((await clicker.next("linked")).channelCount, 1);
  await assert.rejects(clicker.next("pairing", 100), /Missing pairing/);
  sql(`UPDATE clickers SET last_seen = 1 WHERE id = '${winner.id}'`);
  const pingAt = Date.now(); clicker.ws.send("ping"); await clicker.next("pong");
  const account = await (await fetch(`${api}/api/account`, { headers: { Cookie: cookie } })).json();
  const linked = account.devices.find(d => d.id === winner.id);
  assert.deepEqual(linked.channels, [channel.room]);
  assert.ok(linked.last_seen >= pingAt);
  assert.deepEqual(account.devices.map(d => d.last_seen), account.devices.map(d => d.last_seen).sort((a,b) => b-a));
  assert.equal(JSON.stringify(account).includes(winner.token), false);
});

test("signed links reject expiration and revoked channels; channel renaming checks ownership", async () => {
  const channel = await room();
  assert.equal((await post(`/api/rooms/${channel.room}/rename`, { name: "Renamed channel" })).status, 200);
  assert.equal((await post(`/api/rooms/${channel.room}/rename`, { name: " " })).status, 400);
  assert.equal((await post(`/api/rooms/${"0".repeat(32)}/rename`, { name: "Not mine" })).status, 404);
  const invite = legacyInvite(channel.room), nonce = invite.split(".")[0], expiry = Date.now()-1000;
  sql(`UPDATE clicker_invites SET expires = ${expiry} WHERE id = '${nonce}'`);
  const signature = createHmac("sha256", "local-test-only-secret-not-for-production-123456").update(`clicker-invite-v1:${nonce}.${expiry}`).digest("hex");
  assert.equal((await post("/v1/clickers", { name: "Expired", invite: `${nonce}.${expiry}.${signature}` }, "")).status, 400);
  const revoked = legacyInvite(channel.room);
  sql(`UPDATE rooms SET revoked = 1 WHERE id = '${channel.room}'`);
  assert.equal((await post("/v1/clickers", { name: "Revoked", invite: revoked }, "")).status, 400);
  assert.equal((await post(`/api/rooms/${channel.room}/clicker-link`, {})).status, 410);
});


test("retired browser pages lead to Clikka Desktop and billing returns to the desktop app", async () => {
  for (const path of ["/", "/setup", "/setup/", "/assets/old.js", "/manual/" + "a".repeat(32)]) {
    const page = await fetch(api + path, { redirect: "manual" });
    assert.equal(page.status, 302);
    assert.equal(page.headers.get("Location"), "https://clikka.org/#downloads");
  }
  const billing = await fetch(api + "/desktop-billing");
  assert.equal(billing.status, 200);
  assert.match(await billing.text(), /Return to Clikka Desktop/);
});

test("public Manual views receive cues without login but cannot publish; entitlement and revocation apply", async () => {
  const c = await room(false);
  const endpoint = `/v1/rooms/${c.room}/manual`;
  assert.equal((await fetch(`${api}${endpoint}`)).status, 402);
  await assert.rejects(connect(c, "manual"), /402/);
  capacity(0);
  const info = await fetch(`${api}${endpoint}`);
  assert.deepEqual(await info.json(), { name: "Test destination" });
  assert.equal(info.headers.get("Cache-Control"), "no-store");
  const manual = await connect(c, "manual"), tx = await connect(c, "tx");
  manual.send({ type: "arm", armed: true }); await manual.next("armed");
  for (const [index, button] of ["next", "previous"].entries()) {
    tx.send({ type: "click", seq: index + 1, button, sentAt: Date.now() });
    const cue = await manual.next("click"); assert.equal(cue.button, button);
    manual.send({ type: "ack", id: cue.id, status: "submitted" });
    assert.equal((await tx.next("result")).status, "submitted");
  }
  const closed = new Promise(resolve => manual.ws.once("close", resolve));
  manual.send({ type: "click", seq: 1, button: "next", sentAt: Date.now() });
  assert.equal(await closed, 1008);
  const reconnected = await connect(c, "manual"); reconnected.send({ type: "arm", armed: true }); await reconnected.next("armed");
  await assert.rejects(reconnected.next("click", 150), /Missing click/);
  const revoked = new Promise(resolve => reconnected.ws.once("close", resolve));
  assert.equal((await post(`/api/rooms/${c.room}/revoke`, {})).status, 200);
  assert.equal(await revoked, 1008);
  assert.equal((await fetch(`${api}${endpoint}`)).status, 404);
  await assert.rejects(connect(c, "manual"), /404/);
});


test("desktop email codes create a verified session, reject reuse and expire", async () => {
  const email = "desktop@example.com", otp = "726315";
  const seed = (suffix, expires = Date.now() + 600000, attempts = 0) => {
    const now = Date.now(), hash = createHash("sha256").update(otp).digest("base64url");
    sql(`DELETE FROM verification WHERE identifier = 'sign-in-otp-${email}'; INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('desktop-${suffix}', 'sign-in-otp-${email}', '${hash}:${attempts}', ${expires}, ${now}, ${now})`);
  };
  seed("valid");
  assert.equal((await post("/api/auth/sign-in/email-otp", { email, otp }, "", "https://evil.example")).status, 403);
  const signed = await post("/api/auth/sign-in/email-otp", { email, otp }, "");
  assert.equal(signed.status, 200, await signed.clone().text());
  assert.equal((await signed.json()).user.emailVerified, true);
  const session = signed.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  assert.ok(session.includes("session_token="));
  const account = await fetch(`${api}/api/account`, { headers: { Cookie: session } });
  assert.equal(account.status, 200);
  const registered = await account.json();
  assert.equal(registered.user.email, email);
  assert.equal(registered.billing.channelLimit, 1);
  assert.equal(registered.billing.hasCustomer, false);
  assert.equal(registered.billing.status, "trialing");
  assert.equal((await post("/api/auth/sign-in/email-otp", { email, otp }, "")).status, 400);
  seed("expired", Date.now() - 1000);
  assert.equal((await post("/api/auth/sign-in/email-otp", { email, otp }, "")).status, 400);
  seed("locked", Date.now() + 600000, 3);
  assert.equal((await post("/api/auth/sign-in/email-otp", { email, otp }, "")).status, 403);
  assert.equal((await post("/api/auth/sign-out", {}, session)).status, 200);
  assert.equal((await fetch(`${api}/api/account`, { headers: { Cookie: session } })).status, 401);
});

test("account listener capabilities are owner-only, receive-only and isolated without rotating existing tokens", async () => {
  const a = await room(), b = await room();
  const path = `/api/rooms/${a.room}/listener`;
  assert.equal((await post(path, {}, "")).status, 401);
  assert.equal((await post(`/api/rooms/${"f".repeat(32)}/listener`, {})).status, 404);
  const response = await post(path, {});
  assert.equal(response.status, 200);
  const credentials = await response.json();
  assert.equal(credentials.room, a.room);
  assert.equal(credentials.txToken, "");
  const client = await connect(credentials, "client");
  const legacyClient = await connect(a, "client");
  const tx = await connect(a, "tx");
  client.send({ type: "arm", armed: true });
  await tx.next("presence");
  tx.send({ type: "click", button: "next", seq: 1, sentAt: Date.now() });
  const click = await client.next("click");
  assert.equal(click.button, "next");
  await assert.rejects(connect(a, "tx", credentials.clientToken), /401/);
  await assert.rejects(connect(b, "client", credentials.clientToken), /401/);
  const otherOwner = "listener-test-other-owner";
  sql(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('${otherOwner}', 'Other', 'listener-other@example.com', 1, 0, 0)`);
  sql(`UPDATE rooms SET user_id = '${otherOwner}' WHERE id = '${b.room}'`);
  assert.equal((await post(`/api/rooms/${b.room}/listener`, {})).status, 404);
  sql(`UPDATE rooms SET revoked = 1 WHERE id = '${a.room}'`);
  assert.equal((await post(path, {})).status, 404);
  await assert.rejects(connect(credentials, "client"), /402/);
  client.ws.close(); legacyClient.ws.close(); tx.ws.close();
});

test("expiry disconnects an armed receiver on the excess channel and leaves the older channel usable", { timeout: 15000 }, async () => {
  const older = await room(), newer = await room();
  capacity(-1);
  sql(`INSERT INTO channel_capacity SELECT id, ${Date.now() + 4000}, 1 FROM user WHERE email = 'relay@example.com'`);
  const receiver = await connect(newer, "client");
  const closed = new Promise(resolve => receiver.ws.once("close", resolve));
  receiver.send({ type: "arm", armed: true }); await receiver.next("armed");
  assert.equal(await closed, 1008);
  await assert.rejects(connect(newer, "client"), /402/);
  await assert.rejects(connect(newer, "manual"), /402/);
  assert.equal((await post(`/api/rooms/${older.room}/listener`, {})).status, 200);
  assert.equal((await post(`/api/rooms/${older.room}/revoke`, {})).status, 200);
  const restored = await connect(newer, "client");
  restored.ws.close();
});

test("integration keys scope REST and MCP to one channel, log safe outcomes and revoke access", { timeout: 30000 }, async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const account = () => fetch(api + "/api/integrations", { headers: { Cookie: cookie } }).then(r => r.json());
  const c = await room(), other = await room();
  const create = (id = c.room) => post("/api/integrations/create", { room: id });
  assert.equal((await create("f".repeat(32))).status, 409);
  assert.equal((await post("/api/integrations/create", { room: c.room }, "")).status, 401);
  const key = await (await create()).json();
  assert.match(key.secret, /^clikka_[a-f0-9]{64}$/);
  assert.equal((await create()).status, 409);
  const headers = { Authorization: "Bearer " + key.secret, "Content-Type": "application/json" };
  const get = () => fetch(api + "/v1/channel", { headers });
  const send = data => fetch(api + "/v1/cues", { method: "POST", headers, body: JSON.stringify(data) });
  assert.equal((await fetch(api + "/v1/channel", { headers: { Cookie: cookie } })).status, 401);
  assert.equal((await fetch(api + "/mcp", { method: "POST", headers: { ...headers, Origin: "https://invalid.example" } })).status, 403);
  assert.equal((await fetch(api + "/mcp", { headers })).status, 405);
  assert.deepEqual(await (await get()).json(), { id: c.room, name: "Test destination", receivers: 0 });
  assert.equal((await send({ button: "next", room: other.room })).status, 400);
  assert.equal((await send({ button: "x".repeat(16384) })).status, 413);
  assert.equal((await fetch(api + "/mcp", { method: "POST", headers, body: "[]" })).status, 400);
  assert.equal((await send({ button: "next" })).status, 409);
  const receiver = await connect(c, "client"), isolated = await connect(other, "client");
  for (const listener of [receiver, isolated]) {
    listener.send({ type: "arm", armed: true }); await listener.next("armed");
  }
  const result = send({ button: "previous" });
  const click = await receiver.next("click");
  assert.equal(click.transmitterId, key.keyId);
  assert.equal(click.transmitterName, "Clikka API");
  assert.equal(click.expiresAt - click.sentAt, 750);
  assert.equal(click.button, "previous");
  receiver.send({ type: "ack", id: click.id, status: "submitted" });
  assert.deepEqual(await (await result).json(), { button: "previous", status: "submitted" });

  const client = new Client({ name: "clikka-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(api + "/mcp"), { requestInit: { headers } }));
  try {
    assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), ["channel_status", "send_cue"]);
    const status = await client.callTool({ name: "channel_status", arguments: {} });
    assert.equal(JSON.parse(status.content[0].text).receivers, 1);
    assert.equal((await client.callTool({ name: "send_cue", arguments: { button: "sensitive-input" } })).isError, true);
    const call = client.callTool({ name: "send_cue", arguments: { button: "next" } });
    const next = await receiver.next("click");
    assert.equal(next.transmitterName, "Clikka MCP");
    assert.equal(next.button, "next");
    receiver.send({ type: "ack", id: next.id, status: "submitted" });
    assert.equal(JSON.parse((await call).content[0].text).status, "submitted");
    await assert.rejects(isolated.next("click", 100), /Missing click/);
    const timeout = await send({ button: "next" });
    assert.equal(timeout.status, 202);
    assert.equal((await timeout.json()).status, "unknown");
    const view = await account();
    assert.equal(view.channels.find(x => x.id === c.room).keyId, key.keyId);
    assert.equal(view.log[0].outcome, "unknown");
    assert.ok(view.log.some(l => l.source === "API" && l.operation === "Previous" && l.outcome === "submitted"));
    assert.ok(view.log.some(l => l.source === "MCP" && l.operation === "Next" && l.outcome === "submitted"));
    assert.ok(view.log.some(l => l.operation === "tools/call" && l.outcome === "error"));
    assert.ok(!JSON.stringify(view).includes(key.secret));
    assert.ok(!JSON.stringify(view).includes("sensitive-input"));
    assert.equal((await post("/api/integrations/revoke", { room: other.room, keyId: key.keyId })).status, 404);
    assert.equal((await post("/api/integrations/revoke", { room: c.room, keyId: key.keyId })).status, 200);
    assert.equal((await get()).status, 401);
    assert.equal((await fetch(api + "/mcp", { method: "POST", headers })).status, 401);
    const replacement = await (await create()).json();
    assert.notEqual(replacement.secret, key.secret);
    assert.equal((await get()).status, 401);
    headers.Authorization = "Bearer " + replacement.secret;
    capacity(-2);
    assert.equal((await get()).status, 402);
    assert.equal((await send({ button: "next" })).status, 402);
    assert.equal((await post(`/api/rooms/${c.room}/revoke`, {})).status, 200);
    assert.equal((await get()).status, 401);
  } finally {
    await client.close();
    receiver.ws.close(); isolated.ws.close();
  }
});
