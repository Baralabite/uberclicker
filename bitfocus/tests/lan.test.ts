import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { Bonjour } from "bonjour-service";
import { LanReceiver } from "../src/lan.js";
import { lanFrame } from "../../contracts/lan-cues.js";

const id = "aabbccddeeff";
const identity = { transmitterId: id, transmitterName: "Stage clicker" };
const hello = { v: 1, type: "hello", ...identity };
const cue = { v: 1, type: "cue", ...identity, button: "next", idempotencyKey: id + ":00000001:00000002" };
const frame = (value: object) => JSON.stringify(value) + "\n";
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition: () => boolean, timeout = 12_000) {
  const end = Date.now() + timeout;
  while (!condition() && Date.now() < end) await sleep(20);
  assert.ok(condition(), "condition did not become true");
}

test("LAN streams validate both identities, require valid per-press keys and reject mismatched senders", () => {
  assert.deepEqual(lanFrame(frame(hello), id), hello);
  assert.deepEqual(lanFrame(frame(cue), id), cue);
  const phone = "a".repeat(32);
  assert.ok(lanFrame(frame({ ...cue, transmitterId: phone, idempotencyKey: phone + ":00000001:00000002" }), phone));
  assert.equal(lanFrame(frame(cue), "b".repeat(12)), undefined);
  assert.equal(lanFrame(frame({ ...cue, button: "invalid" }), id), undefined);
  assert.equal(lanFrame(frame({ ...cue, idempotencyKey: id + ":00000000:00000002" }), id), undefined);
});

// Exercise the actual Bonjour advertisement and TCP receiver, including a saved-ID reconnect.
test("LAN discovers a remote, connects only after selection and deduplicates split/repeated cues", { timeout: 25_000 }, async () => {
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.write(frame(hello));
  });
  await new Promise<void>(resolve => server.listen(0, "0.0.0.0", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const bonjour = new Bonjour();
  const received: string[] = [];
  let connected = false;
  const receiver = new LanReceiver((button, _sender, remote) => {
    received.push(button + ":" + remote?.transmitterId);
    return true;
  }, ok => { connected = ok; }, new Map());
  try {
    bonjour.publish({ name: "Clikka-" + id, type: "clikka", port: address.port, txt: { v: "1", id, name: identity.transmitterName } });
    await until(() => receiver.choices().some(choice => choice.id === id));
    assert.equal(sockets.size, 0);
    receiver.configure([id], false);
    await until(() => connected && sockets.size === 1);
    let peer = [...sockets][0];
    const line = frame(cue);
    peer.write(line.slice(0, 20));
    peer.write(line.slice(20) + line);
    await until(() => received.length === 1);
    peer.destroy();
    await until(() => sockets.size === 1 && !sockets.has(peer) && connected);
    peer = [...sockets][0];
    peer.write(line + frame({ ...cue, button: "previous", idempotencyKey: id + ":00000001:00000003" }));
    await until(() => received.length === 2);
    assert.deepEqual(received, ["next:" + id, "previous:" + id]);
    receiver.configure([], false);
    await until(() => sockets.size === 0);
  } finally {
    receiver.close();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>(resolve => bonjour.unpublishAll(() => { bonjour.destroy(); resolve(); }));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
