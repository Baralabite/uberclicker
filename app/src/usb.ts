import { desktop, nativeInvoke, NativeSerialPort, type PortInfo } from "./native";
import { NativeFlashPort } from "./native-flash";

// The M5 exposes its CH340 USB bridge even when no Clikka firmware is installed.
const filters = [0x7523, 0x5523, 0x7522].map(usbProductId => ({ usbVendorId: 0x1a86, usbProductId }));
// Arduino ESP32-S3 TinyUSB CDC + HID composite interface on T-Beam Supreme.
filters.push({ usbVendorId: 0x303a, usbProductId: 0x0002 }, { usbVendorId: 0x303a, usbProductId: 0x1001 });
type UsbInfo = { usbVendorId?: number; usbProductId?: number };
export const compatible = (info: UsbInfo) => filters.some(f =>
  f.usbVendorId === info.usbVendorId && f.usbProductId === info.usbProductId);

type BrowserPort = {
  getInfo(): UsbInfo;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  setSignals?(signals: { dataTerminalReady: boolean; requestToSend: boolean }): Promise<void>;
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
};
const serial = () => (navigator as Navigator & { serial: {
  getPorts(): Promise<BrowserPort[]>;
  requestPort(options: { filters: UsbInfo[] }): Promise<BrowserPort>;
} }).serial;
const ids = new WeakMap<BrowserPort, string>();
let sequence = 0;

export interface UsbDevice {
  id: string;
  label: string;
  nativeUsb?: boolean;
  open(): Promise<NativeSerialPort | BrowserPort>;
  flashPort(): NativeFlashPort | BrowserPort;
}
async function openForSettings<T extends Pick<BrowserPort, "close" | "setSignals">>(port: T, nativeUsb: boolean) {
  if (nativeUsb && port.setSignals) {
    try { await port.setSignals({ dataTerminalReady: true, requestToSend: true }); }
    catch (error) { await port.close(); throw error; }
  }
  return port;
}
export async function discoverDevices(): Promise<UsbDevice[]> {
  if (desktop) {
    const ports = (await nativeInvoke<(PortInfo & UsbInfo)[]>("serial_ports")).filter(compatible);
    // macOS publishes both callout and dial-in paths for the same USB interface.
    return ports.filter(p => !p.path.startsWith("/dev/tty.") || !ports.some(other => other.path === p.path.replace("/dev/tty.", "/dev/cu.")))
      .map(p => ({ id: p.path, label: p.label, nativeUsb: p.usbVendorId === 0x303a, open: async () => openForSettings(await NativeSerialPort.open(p.path), p.usbVendorId === 0x303a), flashPort: () => new NativeFlashPort(p.path) }));
  }
  return (await serial().getPorts()).filter(port => compatible(port.getInfo())).map(port => {
    if (!ids.has(port)) ids.set(port, String(++sequence));
    const id = ids.get(port)!;
    return { id, nativeUsb: port.getInfo().usbVendorId === 0x303a, label: `${port.getInfo().usbVendorId === 0x303a ? "ESP32-S3" : "CH340"} USB device ${id}`, async open() { await port.open({ baudRate: 115200 }); return openForSettings(port, port.getInfo().usbVendorId === 0x303a); }, flashPort: () => port };
  });
}
export const authorizeDevice = () => serial().requestPort({ filters });
