import { invoke, isTauri } from "@tauri-apps/api/core";
import { Capacitor, registerPlugin } from "@capacitor/core";

export const desktop = isTauri();
export const mobile = Capacitor.isNativePlatform();
export const nativeInvoke = invoke;
export type OscPacket = { host: string; port: number; bytes: number[] };
export const nativeCue = registerPlugin<{
  send(packet: OscPacket): Promise<void>;
  lanStart(identity: { transmitterId: string; transmitterName: string }): Promise<void>;
  lanStop(): Promise<void>;
  lanStatus(): Promise<{ ready: boolean; receivers: number; pointers: number; error?: string }>;
  lanPointer(sample: import("./pointer-input").Sample): Promise<void>;
  lanSend(cue: { button: "previous" | "next"; idempotencyKey: string }): Promise<{ receivers: number }>;
  checkPlayUpdate(): Promise<{ available: boolean; versionCode?: number }>;
  openAppStore(): Promise<void>;
  getStorefront(): Promise<{ country?: string }>;
  setBackground(options: { colour: string }): Promise<void>;
}>("ClikkaCue");
export type PortInfo = { path: string; label: string; serialNumber?: string; usbVendorId?: number; usbProductId?: number };

export class NativeSerialPort {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  private closing?: Promise<void>;
  private readClosed = false;

  private constructor(private session: number) {
    this.readable = new ReadableStream({
      pull: async controller => {
        try {
          while (!this.readClosed) {
            const bytes = await invoke<number[]>("serial_read", { session });
            if (bytes.length && !this.readClosed) { controller.enqueue(new Uint8Array(bytes)); return; }
          }
        } catch (error) { if (!this.readClosed) controller.error(error instanceof Error ? error : Error(String(error))); }
      },
      cancel: () => { this.readClosed = true; },
    });
    this.writable = new WritableStream({
      write: bytes => invoke<void>("serial_write", { session, bytes: Array.from(bytes) }),
    });
  }

  static async open(path: string) {
    return new NativeSerialPort(await invoke<number>("serial_open", { path }));
  }

  close() {
    return this.closing ??= invoke<void>("serial_close", { session: this.session });
  }

  setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean; break?: boolean }) {
    return invoke<void>("serial_signals", { session: this.session, dataTerminalReady: signals.dataTerminalReady,
      requestToSend: signals.requestToSend, breakEnabled: signals.break });
  }
}
