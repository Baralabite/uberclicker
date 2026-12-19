import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, createConnection } from "node:net";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { batteryForSender, listenBatteries, SignIn, type BatteryReading, type Listener } from "../src/cloud.js";
import { decoder, identifiedCue, keyedCue, listen, type NetworkConfig } from "../src/network.js";

const config: NetworkConfig = {
  source: "osc", port: 8000, group: "", sender: "127.0.0.1",
  previous: "previous", next: "next", previousAddress: "/previous", nextAddress: "/next",
};

test("firmware OSC has an exact padded address and a single 0–127 int32", () => {
  const decode = decoder(config);
  const next = Buffer.from("2f6e6578740000002c69000000000064", "hex");
  assert.equal(decode(next), "next");
  assert.equal(decode(Buffer.from("/previous\0\0\0,i\0\0\0\0\0\0")), "previous");
  assert.equal(decode(next.subarray(0, -1)), undefined);
  assert.equal(decode(Buffer.concat([next, Buffer.alloc(4)])), undefined);
  next[15] = 128;
  assert.equal(decode(next), undefined);
  next[15] = 1;
  next[9] = 102;
  assert.equal(decode(next), undefined);
  assert.throws(() => decoder({ ...config, previousAddress: "/next" }));
});

test("forwarded cues use the fixed Clikka OSC mapping and preserve repeated presses", { timeout: 3000 }, async (t) => {
  const probe = createSocket("udp4");
  probe.bind(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");

  const received: string[] = [];
  const identities: unknown[] = [];
  const ready = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  const stop = listen({ ...config, source: "companion", port }, (cue, _ip, identity) => {
    received.push(cue); identities.push(identity);
    if (received.length === 4) done.resolve();
    return true;
  }, (ok, message) => ok ? ready.resolve() : ready.reject(Error(message)));
  t.after(stop);
  await ready.promise;
  const socket = createSocket("udp4");
  t.after(() => socket.close());
  const next = Buffer.from("/clikka/next\0\0\0\0,i\0\0\0\0\0\x01");
  const previous = Buffer.from("/clikka/previous\0\0\0\0,i\0\0\0\0\0\x01");
  for (const packet of [
    Buffer.from("/next\0\0\0,i\0\0\0\0\0\x01"),
    next, next, previous,
    Buffer.from("/clikka/next\0\0\0\0,iss\0\0\0\0\0\0\0\x01aabbccddeeff\0\0\0\0M5 one\0\0"),
  ]) {
    await new Promise<void>((resolve, reject) => socket.send(packet, port, "127.0.0.1", error => error ? reject(error) : resolve()));
  }
  await done.promise;
  assert.deepEqual(received, ["next", "next", "previous", "next"]);
  assert.deepEqual(identities, [undefined, undefined, undefined, { transmitterId: "aabbccddeeff", transmitterName: "M5 one" }]);
});

test("identified OSC carries the originating remote ID and name on the same cue", () => {
  const id = "aabbccddeeff";
  const bytes = Buffer.from("/clikka/next\0\0\0\0,iss\0\0\0\0\0\0\0\x01" + id + "\0\0\0\0M5 one\0\0");
  assert.deepEqual(identifiedCue(bytes), { button: "next", identity: { transmitterId: id, transmitterName: "M5 one" } });
  assert.equal(identifiedCue(bytes.subarray(0, -1)), undefined);
  assert.equal(identifiedCue(Buffer.concat([bytes, Buffer.alloc(4)])), undefined);
});

for (const source of ["companion", "osc"] as const) {
  test(`keyed OSC suppresses duplicate and conflicting cues in ${source} mode`, { timeout: 3000 }, async (t) => {
    const probe = createSocket("udp4");
    probe.bind(0, "127.0.0.1");
    await once(probe, "listening");
    const { port } = probe.address();
    probe.close();
    await once(probe, "close");

    const next = (key: string) => Buffer.from("/clikka/next/key\0\0\0\0,s\0\0" + key + "\0\0");
    const previous = (key: string) => Buffer.from("/clikka/previous/key\0\0\0\0,s\0\0" + key + "\0\0");
    const key = "aabbccddeeff:83af291b:00000412";
    const other = "aabbccddeeff:83af291b:00000413";
    const identity = { transmitterId: "aabbccddeeff", transmitterName: "M5 one" };
    const identified = Buffer.from("/clikka/next/key\0\0\0\0,sss\0\0\0\0" + key + "\0\0aabbccddeeff\0\0\0\0M5 one\0\0");
    assert.deepEqual(keyedCue(next(key)), { address: "/clikka/next/key", key });
    assert.deepEqual(keyedCue(identified), { address: "/clikka/next/key", key, identity });
    assert.equal(keyedCue(identified.subarray(0, -1)), undefined);
    assert.equal(keyedCue(Buffer.concat([identified, Buffer.alloc(4)])), undefined);
    assert.equal(keyedCue(next(key).subarray(0, -1)), undefined);
    assert.equal(keyedCue(Buffer.concat([next(key), Buffer.alloc(4)])), undefined);
    const decode = decoder({ ...config, nextAddress: "/clikka/next/key" });
    assert.equal(decode(Buffer.from("/clikka/next/key\0\0\0\0,i\0\0\0\0\0\x01")), undefined);

    const received: string[] = [];
    const identities: unknown[] = [];
    const ready = Promise.withResolvers<void>();
    const done = Promise.withResolvers<void>();
    const stop = listen({ ...config, source, port, sender: "", nextAddress: "/clikka/next", previousAddress: "/clikka/previous" }, (cue, _ip, identity) => {
      received.push(cue);
      identities.push(identity);
      if (cue === "previous") done.resolve();
      return true;
    }, (ok, message) => ok ? ready.resolve() : ready.reject(Error(message)));
    t.after(stop);
    await ready.promise;
    const first = createSocket("udp4");
    const second = createSocket("udp4");
    t.after(() => { first.close(); second.close(); });
    for (const [socket, message] of [[first, identified], [second, next(key)], [second, previous(key)], [first, previous(other)]] as const) {
      await new Promise<void>((resolve, reject) => socket.send(message, port, "127.0.0.1", error => error ? reject(error) : resolve()));
    }
    await done.promise;
    assert.deepEqual(received, ["next", "previous"]);
    assert.deepEqual(identities, [identity, undefined]);
  });
}

test("UDP preserves bytes, whitespace and repeated inputs", () => {
  const decode = decoder({ ...config, source: "udp", next: "次 " });
  assert.deepEqual(["次 ", "次 ", "previous", "次", "previous\n"].map((s) => decode(Buffer.from(s))),
    ["next", "next", "previous", undefined, undefined]);
  assert.throws(() => decoder({ ...config, source: "udp", next: "é".repeat(65) }));
});

test("TCP accepts a split line once, ignores incomplete and oversized frames", { timeout: 3000 }, async (t) => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  assert.ok(address && typeof address !== "string");
  probe.close();
  await once(probe, "close");
  const received: string[] = [];
  const ready = Promise.withResolvers<void>();
  const stop = listen({ ...config, source: "tcp", port: address.port }, (cue) => {
    received.push(cue);
    return true;
  }, (ok, message) => ok ? ready.resolve() : ready.reject(Error(message)));
  t.after(stop);
  await ready.promise;
  for (const parts of [["next"], ["x".repeat(129) + "\n"], ["ne", "xt\n"], ["next\n"], ["previous\n"]]) {
    const socket = createConnection(address.port, "127.0.0.1");
    await once(socket, "connect");
    for (const part of parts) {
      socket.write(part);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    socket.end();
    await once(socket, "close");
  }
  assert.deepEqual(received, ["next", "next", "previous"]);
});

test("an account session selects only active channels and saves only the matching listener", async () => {
  const id = "a".repeat(32);
  const token = "b".repeat(64);
  const email = "presenter@example.com";
  const cookie = "__Secure-better-auth.session_token=mock";
  const calls: string[] = [];
  const session = new SignIn(email, async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Origin"), "https://app.clikka.org");
    if (path.endsWith("/send-verification-otp")) return Response.json({});
    if (path.endsWith("/email-otp")) return Response.json({}, { headers: { "Set-Cookie": cookie + "; Secure" } });
    assert.equal(headers.get("Cookie"), cookie);
    if (path === "/api/account") return Response.json({ rooms: [
      { id, name: "Stage", status: "active" },
      { id: "c".repeat(32), name: "Expired", status: "free" },
      { id: "d".repeat(32), name: "Old", status: "active", revoked: 1 },
    ] });
    if (path.endsWith("/listener")) return Response.json({ v: 1, room: id, clientToken: token });
    return Response.json({});
  });
  await session.sendCode();
  await session.verify("012345");
  assert.deepEqual(session.channels, [{ id, name: "Stage" }]);
  await assert.rejects(session.listener("c".repeat(32)));
  assert.deepEqual(await session.listener(id), { email, id, name: "Stage", token });
  session.close();
  assert.equal(calls.at(-1), "/api/auth/sign-out");
  await assert.rejects(session.listener(id));
});

test("Cloud batteries use the channel listener token and preserve zero and unknown readings", async () => {
  const listener: Listener = { id: "a".repeat(32), name: "Stage", email: "presenter@example.com", token: "b".repeat(64) };
  const devices: BatteryReading[] = [
    { id: "c".repeat(32), transmitterId: "aabbccddeeff", name: "M5 one", batteryPercent: 0 },
    { id: "d".repeat(32), transmitterId: "112233445566", name: "M5 two", batteryPercent: null },
  ];
  const poll = async (reply: object, status = 200) => {
    const updated = Promise.withResolvers<BatteryReading[] | undefined>();
    let checked = false;
    const stop = listenBatteries(listener, updated.resolve, async (url, init) => {
      assert.equal(url, `https://api.clikka.org/v1/rooms/${listener.id}/batteries`);
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + listener.token);
      assert.equal(init?.redirect, "error");
      checked = true;
      return Response.json(reply, { status });
    });
    try {
      const result = await updated.promise;
      assert.equal(checked, true);
      return result;
    } finally { stop(); }
  };
  const reply = { v: 1, room: listener.id, devices };
  assert.deepEqual(await poll(reply), devices);
  assert.equal(await poll({ ...reply, room: "f".repeat(32) }), undefined);
  assert.equal(await poll({ ...reply, devices: [{ ...devices[0], batteryPercent: 101 }] }), undefined);
  assert.equal(await poll({ ...reply, devices: [devices[0], devices[0]] }), undefined);
  assert.equal(await poll(reply, 401), undefined);
  assert.equal(batteryForSender(devices), "");
  assert.equal(batteryForSender([devices[0]]), 0);
  assert.equal(batteryForSender(devices, devices[0].transmitterId), 0);
  assert.equal(batteryForSender(devices, devices[1].transmitterId), "");
  assert.equal(batteryForSender([devices[0]], ""), "");
  assert.equal(batteryForSender([devices[0], { ...devices[1], transmitterId: devices[0].transmitterId }], devices[0].transmitterId), "");
});

test("stopping the battery monitor cancels an in-flight request and ignores its response", async () => {
  const listener: Listener = { id: "a".repeat(32), name: "Stage", email: "presenter@example.com", token: "b".repeat(64) };
  const response = Promise.withResolvers<Response>();
  let signal: AbortSignal | null | undefined;
  let updates = 0;
  const stop = listenBatteries(listener, () => updates++, async (_url, init) => {
    signal = init?.signal;
    return response.promise;
  });
  stop();
  assert.equal(signal?.aborted, true);
  response.resolve(Response.json({ v: 1, room: listener.id, devices: [] }));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(updates, 0);
});
