import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeOsc, encodeRemoteOsc, newEndpoint, sendOsc, validateEndpoint } from "../src/osc";
import type { OscPacket } from "../src/native";

test("direct OSC matches Companion integer encoding and pads strings to four-byte boundaries", () => {
  const message = (address: string, argument: string) => Buffer.from(encodeOsc({ address, argument })).toString("latin1");
  assert.equal(message("/next", "-7"), "/next\0\0\0,i\0\0\xff\xff\xff\xf9");
  assert.equal(message("/previous", ""), "/previous\0\0\0,\0\0\0");
  assert.equal(message("/cue", "1.0"), "/cue\0\0\0\0,f\0\0\x3f\x80\0\0");
  assert.equal(message("/go", "live"), "/go\0,s\0\0live\0\0\0\0");
  assert.equal(message("/" + "a".repeat(63), "a".repeat(128)).length, 204);
});

test("reject invalid OSC targets, addresses and out-of-range values before saving", () => {
  const endpoint = { ...newEndpoint(), host: "192.168.0.24" };
  validateEndpoint(endpoint);
  for (const host of ["", "https://example.com", "10.0.0.1:8000", "10.0.0.256", "0.1.02.3"])
    assert.throws(() => validateEndpoint({ ...endpoint, host }), /IPv4/);
  for (const port of [0, 0.1, 65536, NaN])
    assert.throws(() => validateEndpoint({ ...endpoint, port }), /port/);
  for (const address of ["", "next", "/a b", "/a\0b", "/" + "a".repeat(64)])
    assert.throws(() => validateEndpoint({ ...endpoint, previous: { address, argument: "" } }), /OSC address/);
  for (const argument of ["-2147483649", "2147483648", "1".repeat(42) + ".0", "value\0", "a".repeat(129)])
    assert.throws(() => validateEndpoint({ ...endpoint, next: { address: "/go", argument } }));
});

test("each endpoint gets its own cue once, even if another send fails", async () => {
  const a = { ...newEndpoint(), host: "localhost" };
  const b = { ...newEndpoint(), host: "10.10.0.12", port: 9000, previous: { address: "/back", argument: "" } };
  const calls: OscPacket[] = [];
  await assert.rejects(sendOsc([a, b], "previous", async packet => {
    calls.push(packet);
    if (packet.port === 8000) throw Error("unavailable");
  }), /1 of 2/);
  assert.deepEqual(calls, [
    { host: "127.0.0.1", port: 8000, bytes: encodeOsc(a.previous) },
    { host: b.host, port: b.port, bytes: encodeOsc(b.previous) },
  ]);
});

test("direct Bitfocus OSC upgrades the existing mapping to keyed and identified cues", () => {
  const identity = { transmitterId: "a".repeat(32), transmitterName: "Phone" };
  const command = { address: "/clikka/next", argument: "1" };
  const key = "b".repeat(32) + ":1";
  assert.equal(Buffer.from(encodeRemoteOsc(command, identity, key)).toString("latin1"),
    "/clikka/next/key\0\0\0\0,sss\0\0\0\0" + key + "\0\0" + identity.transmitterId + "\0\0\0\0Phone\0\0\0");
  const previous = { address: "/clikka/previous", argument: "1" };
  assert.equal(Buffer.from(encodeRemoteOsc(previous, undefined, key)).toString("latin1"),
    "/clikka/previous/key\0\0\0\0,s\0\0" + key + "\0\0");
  const normal = { address: "/next", argument: "1" };
  assert.deepEqual(encodeRemoteOsc(normal, identity), encodeOsc(normal));
  const custom = { ...command, argument: "2" };
  assert.deepEqual(encodeRemoteOsc(custom, identity), encodeOsc(custom));
});

test("keyed OSC repeats one press key across endpoints and allocates a fresh key for each tap", async () => {
  const endpoint = { ...newEndpoint(), host: "localhost", next: { address: "/clikka/next/key", argument: "1" } };
  const bitfocus = { ...endpoint, port: 9000, next: { address: "/clikka/next", argument: "1" } };
  const identity = { transmitterId: "a".repeat(32), transmitterName: "Phone" };
  const keys: string[] = [];
  const send = async (packet: OscPacket) => {
    const bytes = Buffer.from(packet.bytes);
    const prefix = packet.port === bitfocus.port ? "/clikka/next/key\0\0\0\0,sss\0\0\0\0" : "/clikka/next/key\0\0\0\0,s\0\0";
    assert.equal(bytes.subarray(0, prefix.length).toString(), prefix);
    const key = bytes.subarray(prefix.length, bytes.indexOf(0, prefix.length)).toString();
    assert.match(key, /^[0-9a-f]{32}:1$/);
    if (packet.port === bitfocus.port) assert.equal(bytes.subarray(prefix.length + 36).toString(), identity.transmitterId + "\0\0\0\0Phone\0\0\0");
    keys.push(key);
  };
  await sendOsc([endpoint, bitfocus], "next", send, identity);
  await sendOsc([bitfocus], "next", send, identity);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
});
