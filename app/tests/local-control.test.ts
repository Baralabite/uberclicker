import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deviceCommand } from "../src/local-control";
import { discoverDevices } from "../src/usb";

test("local USB control checks identity and revision, redacts pairing codes and releases each session", async () => {
  const config = JSON.parse(readFileSync(new URL("../../contracts/fixtures/config-default.json", import.meta.url), "utf8"));
  const deviceId = "aabbccddeeff";
  const status = { deviceId, schemaVersion: 4, protocolVersion: 2, claimed: true, setup: false,
    capabilities: { serial_config: true, ota_session: true }, cloud: { pairingCode: "SECRET12", connected: true } };
  const calls: string[] = [];
  let closed = 0, revision = config.revision;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const usb = {
    getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
    open() {
      this.readable = new ReadableStream({ start(c) { controller = c; } });
      this.writable = new WritableStream({ write(bytes) {
        const { id, op } = JSON.parse(new TextDecoder().decode(bytes).slice(3));
        calls.push(op);
        const result = op === "status" ? status : op === "updates" ? { requested: true }
          : { config: { ...config, revision }, session: "edit" };
        controller.enqueue(new TextEncoder().encode(`UC:${JSON.stringify({ v: 2, id, ok: true, result })}\n`));
      } });
    },
    readable: undefined as ReadableStream<Uint8Array> | undefined,
    writable: undefined as WritableStream<Uint8Array> | undefined,
    close() { closed++; },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serial: { getPorts: async () => [usb] } } });
  try {
    const [{ id: port }] = await discoverDevices();
    const args = { port, deviceId, config, secrets: {} };
    const read = await deviceCommand("read", { port });
    assert.deepEqual(read.status?.cloud, { connected: true });
    assert.deepEqual(read.config, config);
    await assert.rejects(deviceCommand("apply", { ...args, deviceId: "wrong" }), /device changed/);
    revision++;
    await assert.rejects(deviceCommand("apply", args), /settings changed/);
    assert.equal(calls.at(-1), "cancel");
    assert.ok(!calls.includes("apply"));
    revision--;
    await deviceCommand("apply", args);
    assert.deepEqual(calls.slice(-5), ["begin", "validate", "apply", "read", "status"]);
    assert.deepEqual(await deviceCommand("update", { port, deviceId }), { requested: true });
    assert.equal(closed, 5);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});
