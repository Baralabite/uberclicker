import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import {
  checkedConfig,
  encodeFrames,
  Reassembler,
  DeviceSession,
  type Transport,
  type Config,
} from "../src/protocol";
const fixture = JSON.parse(
  readFileSync(
    new URL("../../contracts/fixtures/config-default.json", import.meta.url),
    "utf8",
  ),
) as Config;
const schema = JSON.parse(
  readFileSync(
    new URL("../../contracts/config.schema.json", import.meta.url),
    "utf8",
  ),
);
const validate = new Ajv2020({ strict: true }).compile(schema);
test("shared readable fixture validates and contains no secrets", () => {
  assert.ok(validate(fixture), JSON.stringify(validate.errors));
  assert.doesNotMatch(JSON.stringify(fixture), /password|token|pairKey/);
  const bad = structuredClone(fixture);
  (bad as any).password = "private";
  assert.equal(validate(bad), false);
});
test("LoRa band is optional for older devices and independent of the preset", () => {
  assert.equal(checkedConfig(fixture).radioBand, undefined);
  for (const radio of ["balanced", "long_range"]) {
    for (const radioBand of [868, 915]) {
      assert.equal(checkedConfig({ ...fixture, radio, radioBand }).radioBand, radioBand);
    }
  }
  for (const radioBand of ["868", 869.525, 917, null, false]) {
    assert.throws(() => checkedConfig({ ...fixture, radioBand }), /invalid settings/);
  }
});
test("Backlight is an optional device-wide boolean", async () => {
  const { checkedConfig } = await import("../src/protocol");
  for (const backlight of [true, false]) {
    assert.equal(checkedConfig({ ...fixture, backlight }).backlight, backlight);
  }
  for (const backlight of [1, "true", null]) {
    assert.throws(() => checkedConfig({ ...fixture, backlight }), /invalid settings/);
  }
});
test("Cloud settings preserve the HTTPS root and reject other endpoints", async () => {
  const { newAction } = await import("../src/protocol");
  const config = structuredClone(fixture);
  for (const event of ["previous", "next"] as const) {
    config.profiles[0][event].push(newAction("cloud", event));
    const action = checkedConfig(config).profiles[0][event].at(-1)!;
    assert.equal(action.host, "api.uberclicker.com");
    assert.equal(action.port, 443);
  }
  const profile = config.profiles[0].next[0];
  profile.type = "cloud";
  profile.host = "api.clikka.org";
  profile.port = 443;
  assert.equal(checkedConfig(JSON.parse(JSON.stringify(config))).profiles[0].next[0].host, "api.clikka.org");
  profile.port = 80;
  assert.throws(() => checkedConfig(config), /Cloud root URL/);
  profile.port = 443;
  profile.host = "other.example.com";
  assert.throws(() => checkedConfig(config), /Cloud root URL/);
});
test("Cloud pairing accepts only the sender capability and never retries an uncertain save", async () => {
  const { parseCloudPairing } = await import("../src/protocol");
  const code = JSON.stringify({ v: 1, room: "a".repeat(32), token: "b".repeat(64) });
  assert.deepEqual(parseCloudPairing(code), { room: "a".repeat(32), token: "b".repeat(64) });
  for (const invalid of ["bad", "null", JSON.stringify({v:1,room:"a",token:"b"}), JSON.stringify({v:1,room:"a".repeat(32),token:"b".repeat(64),clientToken:"private"})]) assert.throws(() => parseCloudPairing(invalid));
  let saves = 0;
  const d = new DeviceSession({ request: async op => { if (op === "cloud") { saves++; throw Error("uncertain"); } return {}; }, disconnect: async () => {} });
  d.config = structuredClone(fixture);
  d.status = { capabilities: { serial_config: true, cloud_output: true } } as any;
  await assert.rejects(d.configureCloud(code), /uncertain/);
  assert.equal(saves, 1); assert.equal(d.config, undefined);
});
test("cross-language frame fixture is byte exact", () => {
  const vector = JSON.parse(
    readFileSync(
      new URL(
        "../../contracts/fixtures/config-conformance.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(
    Buffer.from(encodeFrames(vector.request, 0, 512)[0]).toString("hex"),
    vector.frameHex,
  );
});
test("all ATT sizes roundtrip multi-byte fragmented messages", () => {
  const q = { v: 2, id: 1, op: "validate", text: "é🦘".repeat(800) };
  for (const size of [20, 23, 64, 185, 512]) {
    const r = new Reassembler();
    let result: unknown;
    for (const f of encodeFrames(q, 5, size)) result = r.feed(f, 5, 100);
    assert.deepEqual(result, q);
  }
});
test("reject oversized, malformed, reordered, duplicate, interleaved, stale and invalid UTF8 fragments", () => {
  assert.throws(() => encodeFrames({ a: "x".repeat(8192) }, 0));
  assert.throws(() => encodeFrames({}, 0, 8));
  const fs = encodeFrames({ a: "test".repeat(100) }, 8);
  for (const alter of [
    "order",
    "duplicate",
    "stream",
    "timeout",
    "header",
    "size",
  ]) {
    const r = new Reassembler();
    r.feed(fs[0], 8, 100);
    assert.throws(() => {
      if (alter === "order") r.feed(fs[2], 8, 200);
      if (alter === "duplicate") r.feed(fs[0], 8, 200);
      if (alter === "stream") {
        const f = fs[1].slice();
        f[3] = 9;
        r.feed(f, 8, 200);
      }
      if (alter === "timeout") r.feed(fs[1], 8, 10100);
      if (alter === "header") r.feed(new Uint8Array([1, 2]), 8);
      if (alter === "size") {
        const f = fs[1].slice();
        f[7] = 33;
        r.feed(f, 8);
      }
    });
    const good = new Reassembler();
    assert.deepEqual(good.feed(encodeFrames({ ok: true }, 1, 512)[0], 1), {
      ok: true,
    });
  }
  const invalid = encodeFrames("x", 1, 512)[0];
  invalid[9] = 255;
  assert.throws(() => new Reassembler().feed(invalid, 1));
});
test("Apply validates before commit and binds expected revision", async () => {
  const calls: any[] = [];
  const transport: Transport = {
    request: async (op, args) => {
      calls.push({ op, args });
      if (op === "begin")
        return { session: "1234567890abcdef", config: fixture };
      if (op === "read") return { config: { ...fixture, revision: 1 } };
      return {};
    },
    disconnect: async () => {},
  };
  const d = new DeviceSession(transport),
    draft = await d.begin();
  draft.profiles[0].name = "My show";
  await d.apply(draft, { wifi: [], pairs: [] });
  assert.deepEqual(
    calls.map((c) => c.op),
    ["begin", "validate", "apply", "read"],
  );
  assert.equal(calls[2].args.expectedRevision, 0);
  assert.equal(calls[1].args.config.profiles[0].name, "My show");
  assert.equal(d.session, undefined);
  assert.equal(d.config!.revision, 1);
});
test("validation failure never sends apply; Apply failure never retries automatically", async () => {
  for (const failure of ["validate", "apply"]) {
    const calls: string[] = [];
    const d = new DeviceSession({
      request: async (op) => {
        calls.push(op);
        if (op === "begin")
          return { session: "1234567890abcdef", config: fixture };
        if (op === failure)
          throw Error(failure === "validate" ? "INVALID" : "PERSIST_FAILED");
        return {};
      },
      disconnect: async () => {},
    });
    const c = await d.begin();
    await assert.rejects(() => d.apply(c, { wifi: [], pairs: [] }));
    assert.equal(
      calls.filter((c) => c === "apply").length,
      failure === "apply" ? 1 : 0,
    );
    if (failure === "apply") {
      assert.equal(d.session, undefined);
      assert.equal(d.config, undefined, "uncertain Apply requires a fresh read");
    }
  }
});
test("cancel sends session; disconnect discards edit and readable state", async () => {
  let args: unknown;
  const d = new DeviceSession({
    request: async (op, a) => {
      args = a;
      return op === "begin"
        ? { session: "1234567890abcdef", config: fixture }
        : {};
    },
    disconnect: async () => {},
  });
  await d.begin();
  await d.cancel();
  assert.deepEqual(args, { session: "1234567890abcdef" });
  await d.begin();
  d.lost();
  assert.equal(d.session, undefined);
  assert.equal(d.config, undefined);
});
test("claim rejects malformed physical code and malformed owner token", async () => {
  let calls = 0;
  const d = new DeviceSession({
    request: async () => {
      calls++;
      return { token: "short" };
    },
    disconnect: async () => {},
  });
  await assert.rejects(() => d.claim("123"));
  assert.equal(calls, 0);
  await assert.rejects(() => d.claim("123456"));
  assert.equal(calls, 1);
});

test("runtime schema rejects bad device state and Unicode byte overflow", async () => {
  const { checkedConfig } = await import("../src/protocol");
  const missing = structuredClone(fixture);
  missing.activeProfile = 3;
  assert.throws(() => checkedConfig(missing));
  const network = structuredClone(fixture);
  network.profiles[0].next[0].type = "tcp";
  assert.throws(() => checkedConfig(network));
  const unicode = structuredClone(fixture);
  unicode.profiles[0].name = "🦘".repeat(12);
  assert.throws(() => checkedConfig(unicode));
  const d = new DeviceSession({
    request: async () => ({
      schemaVersion: 99,
      protocolVersion: 2,
      deviceId: "aabbccddeeff",
    }),
    disconnect: async () => {},
  });
  await assert.rejects(() => d.refresh());
});
test("published protocol docs stay identical", () => {
  assert.equal(
    readFileSync(
      new URL("../../contracts/config-protocol.md", import.meta.url),
      "utf8",
    ),
    readFileSync(
      new URL("../../docs/configuration-protocol.md", import.meta.url),
      "utf8",
    ),
  );
});

test("manual LAN transport refuses plaintext, embedded credentials and ambiguous URLs", async () => {
  const { protectedLanUrl, NativeLanTransport } = await import(
    "../src/transport"
  );
  assert.equal(
    protectedLanUrl("https://clicker.example.net:8443/"),
    "https://clicker.example.net:8443/config/v1",
  );
  for (const url of [
    "http://192.168.1.2",
    "https://user:password@example.net",
    "https://example.net/?token=secret",
    "https://example.net/#token",
    "file:///config",
  ])
    assert.throws(() => protectedLanUrl(url));
  assert.throws(() => new NativeLanTransport("https://example.net"));
});
test("expired validation and failed Cancel release the local edit for recovery", async () => {
  const d = new DeviceSession({
    request: async (op) => {
      if (op === "begin")
        return { session: "1234567890abcdef", config: fixture };
      throw Error("SESSION_EXPIRED");
    },
    disconnect: async () => {},
  });
  const c = await d.begin();
  await assert.rejects(() => d.apply(c, { wifi: [], pairs: [] }));
  assert.equal(d.session, undefined);
  await d.begin();
  await assert.rejects(() => d.cancel());
  assert.equal(d.config, undefined, "failed Cancel requires a fresh read");
  assert.equal(d.session, undefined);
});

test("v2 topology has separate management targets and cue selection with unique bounded peers", async () => {
  const { checkedConfig } = await import("../src/protocol");
  const c = JSON.parse(
    readFileSync(
      new URL("../../contracts/fixtures/config-multi-rx.json", import.meta.url),
      "utf8",
    ),
  ) as Config;
  assert.equal(checkedConfig(c).peers.length, 2);
  assert.equal(c.activePeer, 0);
  const duplicate = structuredClone(c);
  duplicate.peers[1].deviceId = duplicate.peers[0].deviceId;
  assert.throws(() => checkedConfig(duplicate));
  const rx = structuredClone(c);
  rx.role = "rx";
  assert.throws(() => checkedConfig(rx));
  const many = structuredClone(c);
  many.peers = Array.from({ length: 9 }, (_, i) => ({
    ...c.peers[0],
    deviceId: i.toString(16).padStart(12, "0"),
    pairId: i.toString(16).padStart(16, "0"),
  }));
  assert.throws(() => checkedConfig(many));
});
test("receiver proxy keeps identity, failures and mutations isolated from cue selection", async () => {
  const { ReceiverTransport } = await import("../src/protocol");
  const calls: any[] = [];
  const parent: Transport = {
    request: async (op, args) => {
      calls.push({ op, args });
      return {
        deviceId: "112233445566",
        response: { v: 2, id: 9, ok: true, result: { revision: 12 } },
      };
    },
    disconnect: async () => {
      throw Error("Must not disconnect shared Tx");
    },
  };
  const remote = new ReceiverTransport(parent, "112233445566");
  assert.deepEqual(
    await remote.request("apply", {
      session: "1234567890abcdef",
      expectedRevision: 11,
    }),
    { revision: 12 },
  );
  assert.equal(calls[0].op, "receiver");
  assert.deepEqual(calls[0].args, {
    deviceId: "112233445566",
    request: { op: "apply", session: "1234567890abcdef", expectedRevision: 11 },
  });
  await assert.rejects(() => remote.request("claim", { code: "123456" }));
  await remote.disconnect();
  const wrong = new ReceiverTransport(
    {
      request: async () => ({
        deviceId: "223344556677",
        response: { v: 2, id: 9, ok: true, result: {} },
      }),
      disconnect: async () => {},
    },
    "112233445566",
  );
  await assert.rejects(() => wrong.request("read"));
  const offline = new ReceiverTransport(
    {
      request: async () => ({
        deviceId: "112233445566",
        response: {
          v: 2,
          id: 9,
          ok: false,
          error: { code: "REMOTE_UNAVAILABLE" },
        },
      }),
      disconnect: async () => {},
    },
    "112233445566",
  );
  await assert.rejects(() => offline.request("read"), /REMOTE_UNAVAILABLE/);
});

test("durable Apply ID is saved before send and resolved after reconnect without replay", async () => {
  const { ReceiverTransport } = await import("../src/protocol");
  let persisted: string | undefined;
  const trace: string[] = [];
  let applies = 0;
  const config = { ...structuredClone(fixture), role: "rx" as const };
  const parent: Transport = {
    request: async (_op, args) => {
      const request = args!.request as any;
      let result: any = {};
      trace.push(request.op);
      if (request.op === "begin")
        result = { session: "1234567890abcdef", config };
      if (request.op === "apply") {
        applies++;
        assert.equal(persisted, request.transactionId);
        throw Error("REMOTE_TIMEOUT");
      }
      if (request.op === "result")
        result = {
          state: "applied",
          transactionId: request.transactionId,
          revision: 1,
        };
      if (request.op === "read")
        result = { config: { ...config, revision: 1 } };
      return {
        deviceId: "112233445566",
        response: { v: 2, id: 1, ok: true, result },
      };
    },
    disconnect: async () => {},
  };
  const journal = {
    load: async () => persisted,
    save: async (id: string) => {
      trace.push("persist");
      persisted = id;
    },
    clear: async () => {
      persisted = undefined;
    },
  };
  const first = new DeviceSession(
    new ReceiverTransport(parent, "112233445566"),
    journal,
  );
  const c = await first.begin();
  await assert.rejects(() =>
    first.apply(c, { wifi: [], pairs: [] }),
  );
  assert.match(persisted!, /^[0-9a-f]{32}$/);
  assert.ok(trace.indexOf("persist") < trace.indexOf("apply"));
  const reconnected = new DeviceSession(
    new ReceiverTransport(parent, "112233445566"),
    journal,
  );
  await reconnected.restorePending();
  await assert.rejects(() => reconnected.begin(), /Resolve/);
  assert.equal((await reconnected.resolveApply()).state, "applied");
  assert.equal(applies, 1);
  assert.equal(persisted, undefined);
  assert.equal(reconnected.config!.revision, 1);
});
test("unknown or mismatched receipts never invent success or replay Apply", async () => {
  const { ReceiverTransport } = await import("../src/protocol");
  let saved: string | undefined = "e".repeat(32);
  let bad = false;
  const calls: string[] = [];
  const transport: Transport = {
    request: async (_op, args) => {
      const r = args!.request as any;
      calls.push(r.op);
      return {
        deviceId: "112233445566",
        response: {
          v: 2,
          id: 1,
          ok: true,
          result: {
            state: bad ? "applied" : "unknown",
            transactionId: bad ? "f".repeat(32) : r.transactionId,
            revision: 2,
          },
        },
      };
    },
    disconnect: async () => {},
  };
  const session = new DeviceSession(
    new ReceiverTransport(transport, "112233445566"),
    {
      load: async () => saved,
      save: async (id) => {
        saved = id;
      },
      clear: async () => {
        saved = undefined;
      },
    },
  );
  await session.restorePending();
  assert.equal((await session.resolveApply()).state, "unknown");
  assert.equal(saved, "e".repeat(32));
  bad = true;
  await assert.rejects(() => session.resolveApply(), /unknown/);
  assert.equal(saved, "e".repeat(32));
  assert.deepEqual(calls, ["result", "result"]);
  await session.discardPending();
  assert.equal(saved, undefined);
});

test("removing receiver membership never silently retargets cues", async () => {
  const { removeReceiver } = await import("../src/protocol");
  const c = JSON.parse(
    readFileSync(
      new URL("../../contracts/fixtures/config-multi-rx.json", import.meta.url),
      "utf8",
    ),
  ) as Config;
  assert.throws(
    () => removeReceiver(structuredClone(c), c.peers[0].deviceId),
    /explicitly/,
  );
  c.peers.push({
    ...c.peers[0],
    deviceId: "334455667788",
    pairId: "2122232425262728",
    name: "Third",
  });
  c.peers.push({
    ...c.peers[0],
    deviceId: "445566778899",
    pairId: "3132333435363738",
    name: "Fourth",
  });
  c.activePeer = 2;
  removeReceiver(c, "112233445566");
  assert.equal(c.peers[c.activePeer].deviceId, "334455667788");
  assert.equal(c.activePeer, 1);
});


test("serial updates request a physical confirmation screen only after edit resolution", async () => {
  const calls: string[] = [];
  let accepted = true;
  const d = new DeviceSession({
    request: async (op) => {
      calls.push(op);
      return { requested: accepted };
    },
    disconnect: async () => {},
  });
  await assert.rejects(() => d.openUpdateSession(), /USB serial/);
  d.config = structuredClone(fixture);
  d.status = {
    deviceId: "aabbccddeeff", boardId: "thinknode_m5", firmwareVersion: "0.1.0",
    schemaVersion: 4, protocolVersion: 2, revision: 0, setup: true, editing: false,
    claimed: true, capabilities: { ble_config: false, serial_config: true, lan_config: false,
      setup_hotspot: false, outputs: [], ota_session: false },
  };
  await assert.rejects(() => d.openUpdateSession(), /USB serial/);
  d.status.capabilities.ota_session = true;
  d.session = "1234567890abcdef";
  await assert.rejects(() => d.openUpdateSession(), /current edit/);
  d.session = undefined;
  d.pendingApply = "a".repeat(32);
  await assert.rejects(() => d.openUpdateSession(), /current edit/);
  d.pendingApply = undefined;
  assert.deepEqual(calls, []);
  accepted = false;
  await assert.rejects(() => d.openUpdateSession(), /not accepted/);
  accepted = true;
  await d.openUpdateSession();
  assert.deepEqual(calls, ["updates", "updates"]);
  d.status.setup = false;
  await d.openUpdateSession(); // USB does not require opening pairing/setup.
  d.status.capabilities.serial_config = false;
  await assert.rejects(() => d.openUpdateSession(), /USB serial/);
  assert.equal(calls.length, 3);
});


test("serial setup reads settings without screen-code authentication", async () => {
  const calls: string[] = [];
  const d = new DeviceSession({
    request: async (op) => {
      calls.push(op);
      return { config: structuredClone(fixture) };
    }, disconnect: async () => {},
  });
  await d.read();
  assert.deepEqual(calls, ["read"]);
  assert.deepEqual(d.config, fixture);
});

test("Wi-Fi accepts a dynamic list and rejects duplicate, empty and oversized names", () => {
  const c = structuredClone(fixture);
  c.wifi = Array.from({ length: 20 }, (_, i) => ({ ssid: `Network ${i}`, configured: i % 2 === 0 }));
  assert.equal(checkedConfig(c).wifi.length, 20);
  c.wifi.push({ ...c.wifi[0] });
  assert.throws(() => checkedConfig(c), /unique/);
  for (const ssid of ["", "é".repeat(17), "bad\0name"]) {
    c.wifi = [{ ssid, configured: false }];
    assert.throws(() => checkedConfig(c));
  }
  c.wifi = [];
  assert.deepEqual(checkedConfig(c).wifi, []);
});

test("per-event actions retain independent OSC destinations and reject invalid lists", async () => {
  const { newAction, MAX_ACTIONS } = await import("../src/protocol");
  const config = structuredClone(fixture);
  config.profiles[0].next = [newAction("lora", "next"),
    { ...newAction("osc_udp", "next"), host: "192.168.1.10", port: 8000 },
    { ...newAction("osc_udp", "next"), host: "stage.local", port: 9000, osc: "/cue" }];
  config.profiles[0].previous = [];
  const roundtrip = checkedConfig(JSON.parse(JSON.stringify(config)));
  assert.deepEqual(roundtrip.profiles[0].next.map(a => [a.type, a.host, a.port]), [
    ["lora", "", 8000], ["osc_udp", "192.168.1.10", 8000], ["osc_udp", "stage.local", 9000],
  ]);
  config.profiles[0].next[2].enabled = false;
  assert.equal(checkedConfig(config).profiles[0].next[2].enabled, false);
  const removedAction = { ...newAction("tcp", "previous"), type: "propresenter", host: "stage.local", port: 50001 };
  const oldConfig = { ...config, profiles: [{ ...config.profiles[0], previous: [removedAction, newAction("ble_keyboard", "previous")] }] };
  assert.throws(() => checkedConfig(oldConfig), /invalid settings/);
  const session = new DeviceSession({
    async request() { return { session: "edit", config: oldConfig }; },
    async disconnect() {},
  });
  await session.read();
  assert.equal(session.removedLegacyActions, true);
  assert.deepEqual(session.config?.profiles[0].previous.map(a => a.type), ["ble_keyboard"]);
  assert.deepEqual(session.config?.profiles[0].next, config.profiles[0].next);
  assert.equal((await session.begin()).profiles[0].previous.length, 1);
  assert.equal(oldConfig.profiles[0].previous.length, 2);
  config.profiles[0].next = Array.from({ length: MAX_ACTIONS }, () => newAction("ble_keyboard", "next"));
  checkedConfig(config);
  config.profiles[0].next.push(newAction("ble_keyboard", "next"));
  assert.throws(() => checkedConfig(config));
  config.profiles[0].next = [{ ...newAction("tcp", "next"), host: "stage.local", port: 0 }];
  assert.throws(() => checkedConfig(config));
  config.profiles[0].next[0].port = 8000;
  config.profiles[0].next[0].payload = "🦘".repeat(33);
  assert.throws(() => checkedConfig(config), /128 UTF-8/);
  config.profiles[0].next[0].payload = "next\0cue";
  assert.throws(() => checkedConfig(config), /null characters/);
  assert.throws(() => checkedConfig(JSON.parse(readFileSync(new URL("../../contracts/fixtures/config-v3.json", import.meta.url), "utf8"))));
});

test("LoRa group keys stay in USB secret edits and require firmware support", async () => {
  const { radioKeyEdit, randomHex } = await import("../src/protocol");
  const key = randomHex(32);
  const replace = radioKeyEdit("replace", " " + key.toUpperCase() + " ");
  assert.deepEqual(replace, { op: "replace", value: key });
  for (const op of ["keep", "clear"]) assert.deepEqual(radioKeyEdit(op, key), { op });
  for (const invalid of ["", "0".repeat(64), key.slice(1), "x".repeat(64)])
    assert.throws(() => radioKeyEdit("replace", invalid));
  let supported = false, configured = false;
  const session = new DeviceSession({
    async request(op, args) {
      if (op === "status") return {
        deviceId: "aabbccddeeff", protocolVersion: 2, schemaVersion: 4, claimed: false,
        setup: false, radioKeyConfigured: configured,
        capabilities: { serial_config: true, radio_hmac: supported },
      };
      if (op === "begin" || op === "read") return { session: "s", config: structuredClone(fixture) };
      if (op === "validate") {
        assert.deepEqual(args?.secrets, { radioKey: replace, wifi: [], pairs: [] });
        assert.ok(!JSON.stringify(args?.config).includes(key));
      } else if (op === "apply") {
        assert.ok(!JSON.stringify(args).includes(key));
        configured = true;
      } else assert.fail(op);
      return {};
    },
    async disconnect() {},
  });
  await session.refresh();
  const draft = await session.begin();
  const secrets = { radioKey: replace, wifi: [], pairs: [] };
  await assert.rejects(session.apply(draft, secrets), /authenticated LoRa/);
  supported = true;
  await session.refresh();
  await session.apply(draft, secrets);
  assert.equal(session.status?.radioKeyConfigured, true);
  assert.ok(!JSON.stringify(session.config).includes(key));
});
test("USB to Desktop is exclusive with a keyboard on the same button", async () => {
  const { newAction } = await import("../src/protocol");
  const config = structuredClone(fixture);
  const profile = config.profiles[0];
  profile.next = [newAction("usb_companion", "next")];
  profile.previous = [newAction("ble_keyboard", "previous")];
  assert.equal(checkedConfig(config), config);
  profile.next.push(newAction("ble_keyboard", "next"));
  assert.throws(() => checkedConfig(config), /either Keyboard/);
  profile.next[1].enabled = false;
  assert.equal(checkedConfig(config), config);
  profile.next.push(newAction("usb_companion", "next"));
  assert.throws(() => checkedConfig(config), /either Keyboard/);
});
