import { NativeSerialPort, nativeInvoke, type PortInfo } from "./native";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const normalize = (serial?: string) => serial?.replaceAll(":", "").toLowerCase();

// The pinned esptool Transport expects the Web Serial port shape, not its browser chooser.
export class NativeFlashPort {
  private port?: NativeSerialPort;
  constructor(private device: PortInfo) {}
  matchesSerial(serial?: string) {
    const id = normalize(this.device.serialNumber);
    return !!id && /^[0-9a-f]{12}$/.test(id) && id === normalize(serial);
  }

  async waitForReceiver() {
    for (let i = 0; i < 40; i++) {
      await wait(200);
      const ports = await nativeInvoke<PortInfo[]>("serial_ports");
      if (ports.some(p => p.usbVendorId === 0x303a && p.path === this.device.path &&
        p.serialNumber === this.device.serialNumber)) return;
    }
    throw Error("Firmware verified. Reconnect the receiver to restart it.");
  }

  private async bootloader() {
    if (!this.matchesSerial(this.device.serialNumber)) throw Error("Unable to identify the receiver USB serial number.");
    // Arduino ESP32-S3 CDC enters download mode on this sequence of line changes.
    const port = await NativeSerialPort.open(this.device.path);
    try {
      for (const active of [false, true, false]) {
        await wait(120);
        await port.setSignals({ requestToSend: active });
        await wait(120);
        await port.setSignals({ dataTerminalReady: active });
      }
      await wait(500);
    } finally {
      await port.readable.cancel().catch(() => {});
      await port.close();
    }
    // The ROM uses the same MAC with colons and may have a different path.
    for (let i = 0; i < 40; i++) {
      const ports = await nativeInvoke<PortInfo[]>("serial_ports");
      const match = ports.find(p => p.usbVendorId === 0x303a && p.usbProductId === 0x1001 &&
        !p.path.startsWith("/dev/tty.") && this.matchesSerial(p.serialNumber) &&
        (p.path !== this.device.path || p.serialNumber !== this.device.serialNumber));
      if (match) return match.path;
      await wait(200);
    }
    throw Error("Receiver bootloader unavailable. Reconnect the USB cable and try again.");
  }
  get readable() { return this.port?.readable ?? null; }
  get writable() { return this.port?.writable ?? null; }
  getInfo() { return {}; }
  async open({ baudRate }: { baudRate: number }) {
    if (baudRate !== 115200) throw Error("The native installer requires 115200 baud.");
    if (this.port) throw Error("USB device is already open.");
    const path = this.device.usbVendorId === 0x303a ? await this.bootloader() : this.device.path;
    this.port = await NativeSerialPort.open(path);
  }
  async close() {
    const port = this.port;
    this.port = undefined;
    if (port && !port.readable.locked) await port.readable.cancel().catch(() => {});
    await port?.close();
  }
  setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean; break?: boolean }) {
    if (!this.port) throw Error("USB device is disconnected.");
    return this.port.setSignals(signals);
  }
}

export const firmwareBytes = async (path: string, expectedSha256?: string) =>
  new Uint8Array(await nativeInvoke<number[]>("firmware_download", { path, expectedSha256 }));
