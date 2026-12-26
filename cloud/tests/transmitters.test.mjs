import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import ts from "typescript";

// Exercise the actual Durable Object with an in-memory Cloudflare socket/storage adapter.
class Socket {
  messages = []; attachment; closed;
  send(text) { this.messages.push(JSON.parse(text)); }
  close(code) { this.closed = code; }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return structuredClone(this.attachment); }
}
let session = 0;
const module = { exports: {} };
const compile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const protocol = {};
new Function("exports", compile("../src/cue-protocol.ts"))(protocol);
const identity = {};
new Function("exports", compile("../../contracts/device-identity.ts"))(identity);
const activity = {};
const workers = { DurableObject: class { constructor(ctx, env) { this.ctx = ctx; this.env = env; } } };
new Function("require", "exports", compile("../src/activity.ts"))(name => name === "./accounts"
  ? { hash: async value => createHash("sha256").update(value).digest("hex") } : workers, activity);
const source = compile("../src/index.ts");
new Function("require", "module", "exports", "WebSocketPair", "WebSocketRequestResponsePair", "Response", "setTimeout", "clearTimeout", source)(
  name => {
    if (name === "cloudflare:workers") return workers;
    if (name === "./activity") return activity;
    if (name === "./integrations") return {};
    if (name === "./listeners") return { validListener: async () => false };
    if (name === "./cue-protocol") return protocol;
    if (name === "../../contracts/device-identity") return identity;
    if (name === "./accounts") return { hash: async token => token, hex: () => (++session).toString(16).padStart(32, "0"), json: (_, status) => ({ status }) };
    if (name === "./billing" || name === "./billing-account" || name === "./clickers") return {};
    throw Error(name);
  }, module, module.exports,
  class { constructor() { this[0] = new Socket(); this[1] = new Socket(); } }, class {},
  class { constructor(_, init) { Object.assign(this, init); } }, () => 0, () => {},
);
async function room(env = {}) {
  const sockets = [], stored = new Map();
  env.DB = { prepare: () => ({ bind: () => ({
    first: async () => ({ user_id: "owner", pro_until: Date.now() + 60000 }),
    all: async () => ({ results: [] })
  }) }) };
  const ctx = {
    waitUntil(promise) { promise.catch(error => { throw error; }); }, setWebSocketAutoResponse() {}, blockConcurrencyWhile: fn => fn(),
    getWebSockets: role => sockets.filter(ws => !ws.closed && (!role || ws.role === role)),
    acceptWebSocket: (ws, tags) => { ws.role = tags[0]; ws.tags = tags; sockets.push(ws); },
    getTags: ws => ws.tags,
    storage: { get: async key => stored.get(key), put: async (key, value) => {
      if (typeof key === "string") stored.set(key, value);
      else for (const [name, item] of Object.entries(key)) stored.set(name, item);
    }, setAlarm: async () => {}, deleteAlarm: async () => {} },
  };
  const room = new module.exports.ClickRoom(ctx, env);
  await room.initialize({ tx: "a".repeat(64), client: "b".repeat(64) }, Date.now() + 60000);
  await room.refreshEntitlement("0".repeat(32));
  const connect = async (role, continent) => {
    const request = new Request(`https://relay.test/v1/rooms/${"0".repeat(32)}/${role}`, { headers: { Authorization: `Bearer ${(role === "tx" ? "a" : "b").repeat(64)}` } });
    request.cf = { continent };
    const response = await room.fetch(request);
    return { response, ws: sockets.at(-1) };
  };
  const send = (ws, data) => room.webSocketMessage(ws, JSON.stringify({ v: 1, ...data }));
  return { connect, send };
}

test("multiple transmitters retain their stable identity and acknowledgements are isolated", async () => {
  const { connect, send } = await room();
  const { ws: receiver } = await connect("client");
  send(receiver, { type: "arm", armed: true });
  const { ws: tx1 } = await connect("tx"), { ws: tx2, response } = await connect("tx");
  assert.equal(response.status, 101);
  for (const [tx, transmitterId] of [[tx1, "aabbccddeeff"], [tx2, "112233445566"]]) {
    const idempotencyKey = `${transmitterId}:83af291b:00000412`;
    send(tx, { type: "click", seq: 1, button: "next", sentAt: Date.now(), transmitterId, idempotencyKey });
    const click = receiver.messages.at(-1);
    assert.equal(click.type, "click"); assert.equal(click.transmitterId, transmitterId);
    assert.equal(click.id, `${tx.attachment.session}:1`);
    assert.equal(click.idempotencyKey, idempotencyKey);
    send(receiver, { type: "ack", id: click.id, status: "submitted" });
    assert.equal(tx.messages.at(-1).id, click.id);
  }
  assert.equal(tx1.messages.filter(m => m.type === "result").length, 1);
  assert.equal(tx2.messages.filter(m => m.type === "result").length, 1);
});

test("malformed or mismatched hardware keys never reach listeners", async () => {
  const { connect, send } = await room();
  const { ws: receiver } = await connect("client");
  await send(receiver, { type: "arm", armed: true });
  for (const idempotencyKey of [null, 42, "invalid", "aabbccddeeff:00000000:00000001",
    "aabbccddeeff:00000001:00000000", "112233445566:00000001:00000001"]) {
    const { ws: tx } = await connect("tx");
    await send(tx, { type: "click", seq: 1, button: "next", sentAt: Date.now(), transmitterId: "aabbccddeeff", idempotencyKey });
    assert.equal(tx.closed, 1008);
  }
  assert.equal(receiver.messages.some(m => m.type === "click"), false);
});

test("legacy clicks remain compatible; malformed identities fail closed; room limits stay bounded", async () => {
  const { connect, send } = await room();
  const { ws: receiver } = await connect("client"); send(receiver, { type: "arm", armed: true });
  const { ws: legacy } = await connect("tx");
  send(legacy, { type: "click", seq: 1, button: "previous", sentAt: Date.now() });
  assert.equal(receiver.messages.at(-1).type, "click");
  assert.equal(receiver.messages.at(-1).transmitterId, undefined);
  assert.equal(receiver.messages.at(-1).idempotencyKey, receiver.messages.at(-1).id);
  const count = receiver.messages.length;
  send(legacy, { type: "click", seq: 2, button: "next", sentAt: Date.now(), transmitterId: "invalid" });
  assert.equal(legacy.closed, 1008); assert.equal(receiver.messages.length, count);
  for (let i = 0; i < 8; i++) assert.equal((await connect("tx")).response.status, 101);
  assert.equal((await connect("tx")).response.status, 409);
});

test("only submitted ACKs report, and the transmitter gets its result before a stalled or failed report", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 3600000 });
  const started = Promise.withResolvers(), stalled = Promise.withResolvers();
  const reports = [];
  const { connect, send } = await room({
    ACTIVITY: { getByName: () => ({ record(...args) { reports.push(args); started.resolve(); return stalled.promise; } }) }
  });
  const { ws: receiver } = await connect("client", "NA");
  send(receiver, { type: "arm", armed: true });
  const { ws: tx } = await connect("tx", "OC");
  let seq = 0;
  function cue(status) {
    send(tx, { type: "click", seq: ++seq, button: "next", sentAt: Date.now() });
    const click = receiver.messages.at(-1);
    assert.equal(click.type, "click");
    assert.ok(!JSON.stringify(click).includes("OC"));
    send(receiver, { type: "ack", id: click.id, status });
    assert.equal(tx.messages.at(-1).status, status);
  }
  cue("rejected"); cue("unknown");
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(reports.length, 0);
  cue("submitted");
  assert.equal(reports.length, 0);
  await started.promise;
  cue("submitted");
  stalled.reject(new Error("unavailable"));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(reports[0][1], /^[a-f0-9]{64}$/);
  assert.deepEqual(reports, [["OC", reports[0][1]], ["OC", reports[0][1]]]);
});

test("the globe requires three distinct recent accounts even when they share one dot", async t => {
  const minute = 60000, day = 1440 * minute, base = 6000 * minute;
  t.mock.timers.enable({ apis: ["Date"], now: base });
  const viewer = new Socket(), kv = new Map([
    ["EU", { hourly: { start: base, slots: [17] }, dots: [], pings: [] }],
    ["AF", { dots: [base - minute], pings: [] }],
    ["AS", [base - minute]]
  ]);
  let alarm = base - minute + day;
  const globe = new activity.GlobeActivity({ getWebSockets: () => [viewer], storage: {
    kv: { list: () => kv.entries(), get: key => structuredClone(kv.get(key)), put: (key, value) => kv.set(key, value), delete: key => kv.delete(key) },
    getAlarm: async () => alarm, setAlarm: async at => { alarm = at; }
  } }, {});
  assert.deepEqual(globe.snapshot().active, ["AF", "AS"]);
  assert.equal(globe.snapshot().showGlobe, false);
  await globe.record("OC", "first");
  await globe.record("XX", "second");
  await globe.record("OC", "first");
  assert.deepEqual(viewer.messages, [{ping: "OC", showGlobe: false}, {ping: "OC", showGlobe: false}]);
  assert.equal(kv.get("OC"), base);
  assert.deepEqual(globe.snapshot(), { window: 6000, active: ["AF", "AS", "OC"], pings: [], showGlobe: false });
  await globe.record("OC", "second");
  assert.equal(globe.snapshot().showGlobe, false);
  await globe.record("OC", "third");
  assert.deepEqual(viewer.messages.at(-1), { ping: "OC", showGlobe: true });
  assert.equal(globe.snapshot().showGlobe, true);
  t.mock.timers.tick(minute);
  await globe.record("OC", "first");
  await globe.record("OC", "fourth");
  assert.equal(globe.snapshot().showGlobe, true);
  assert.equal(kv.get("OC"), base + minute);
  t.mock.timers.setTime(alarm);
  await globe.alarm();
  assert.deepEqual(viewer.messages.at(-1).active, ["OC"]);
  assert.equal(viewer.messages.at(-1).showGlobe, true);
  assert.equal(alarm, base + day);
  t.mock.timers.setTime(alarm);
  await globe.alarm();
  assert.equal(viewer.messages.at(-1).showGlobe, false);
  assert.equal(alarm, base + day + minute);
  t.mock.timers.setTime(alarm);
  await globe.alarm();
  assert.equal(kv.size, 0);
  assert.deepEqual(viewer.messages.at(-1).active, []);
  const fake = new Request("https://relay.test/", { headers: { "CF-IPCountry": "US", "continent": "NA" } });
  assert.equal(activity.senderRegion(fake), undefined);
});

test("two listener confirmations for the same click produce only one public pulse", async () => {
  const reports = [];
  const { connect, send } = await room({ ACTIVITY: { getByName: () => ({ record: region => reports.push(region) }) } });
  const listeners = [(await connect("client")).ws, (await connect("client")).ws];
  for (const ws of listeners) send(ws, { type: "arm", armed: true });
  const { ws: tx } = await connect("tx", "OC");
  send(tx, { type: "click", seq: 1, button: "next", sentAt: Date.now() });
  for (const ws of listeners) send(ws, { type: "ack", id: ws.messages.at(-1).id, status: "submitted" });
  await Promise.resolve();
  assert.deepEqual(reports, ["OC"]);
});

test("grid cells stay within 100 km of the network estimate, including poles and the antimeridian", async () => {
  const { areaCenter } = await import("../../website/dist/globe.mjs");
  const area = (lat, lon) => activity.senderRegion({ cf: { continent: "OC", latitude: String(lat), longitude: String(lon) } });
  const rad = Math.PI / 180;
  for (let i = 0; i <= 144; i++) {
    for (const delta of [-1e-7, 0, 1e-7]) {
      const lat = Math.min(90, Math.max(-90, -90 + i * 1.25 + delta));
      for (const lon of [-180, -179.99999, -5.84, 151.2, 179.99999, 180]) {
        const code = area(lat, lon);
        assert.ok(activity.validRegion(code));
        const [x, y] = areaCenter(code);
        const a = Math.sin((lat-y)*rad/2)**2 + Math.cos(lat*rad)*Math.cos(y*rad)*Math.sin((lon-x)*rad/2)**2;
        assert.ok(2*6371*Math.asin(Math.sqrt(a)) < 100, code);
      }
    }
  }
  assert.equal(area(-33.86, 151.21), area(-33.87, 151.22));
  assert.notEqual(area(-33.86, 151.21), area(-37.81, 144.96));
  for (const bad of ["", " ", "NaN", "Infinity", 91, -91]) assert.equal(area(bad, 20), "OC");
  for (const code of ["OC:0:290", "OC:144:1", "OC:-1:2", "OC:53:1:1", "OC:-27.41:153.02"]) {
    assert.equal(activity.validRegion(code), false);
    assert.equal(areaCenter(code), undefined);
  }
});
