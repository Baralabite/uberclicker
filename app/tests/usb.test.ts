import { test } from "node:test";
import assert from "node:assert/strict";
import { discoverDevices, authorizeDevice } from "../src/usb";

test("scan lists only compatible bridges and both operations target the chosen port", async () => {
  const opened: number[] = [];
  const make = (product: number, index: number) => ({
    getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: product }),
    open: async () => { opened.push(index); },
  });
  const first = make(0x7523, 1), second = make(0x5523, 2), pluggedInM5 = make(0x7522, 3), unrelated = make(0x9999, 4);
  let connected = [unrelated, first, second, pluggedInM5];
  Object.defineProperty(navigator, "serial", { configurable: true, value: {
    getPorts: async () => connected,
    requestPort: async ({ filters }: { filters: unknown[] }) => {
      assert.deepEqual(filters, [first.getInfo(), second.getInfo(), pluggedInM5.getInfo(), { usbVendorId: 0x303a, usbProductId: 2 }, { usbVendorId: 0x303a, usbProductId: 0x1001 }]); return pluggedInM5;
    },
  } });
  try {
    const devices = await discoverDevices();
    assert.equal(devices.length, 3);
    assert.notEqual(devices[0].id, devices[1].id);
    assert.deepEqual(opened, []);
    assert.equal(await authorizeDevice(), pluggedInM5);
    assert.equal(await devices[2].open(), pluggedInM5);
    assert.equal(devices[2].flashPort(), pluggedInM5);
    assert.deepEqual(opened, [3]);
    const signals: unknown[] = [];
    const nativeBoard = {
      ...make(0x1001, 5),
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      setSignals: async (value: unknown) => { signals.push(value); },
    };
    connected = [nativeBoard];
    const [board] = await discoverDevices();
    assert.equal(board.nativeUsb, true);
    await board.open();
    assert.deepEqual(signals, [{ dataTerminalReady: true, requestToSend: true }]);
    connected = [second];
    assert.deepEqual((await discoverDevices()).map(d => d.id), [devices[1].id]);
  } finally { Reflect.deleteProperty(navigator, "serial"); }
});
