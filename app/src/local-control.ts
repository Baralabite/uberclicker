import { listen } from "@tauri-apps/api/event";
import { desktop, nativeInvoke } from "./native";
import { checkedConfig, DeviceSession, keepPairs, radioKeyEdit, type Secrets } from "./protocol";
import { SerialTransport } from "./serial";
import { discoverDevices } from "./usb";

// The native listener validates each operation against companion-tools.json.
// Only register specific UI operations. Never dispatch arbitrary IPC or URLs.
type Handler = (args: Record<string, unknown>) => unknown;
const handlers = new Map<string, Handler>();
export function localControls(actions: Record<string, Handler>) {
  if (desktop) for (const [name, handler] of Object.entries(actions)) handlers.set(name, handler);
}

type Request = { id: string; tool: string; args: Record<string, unknown>; expires: number };
export async function listenForControl() {
  return listen<Request>("clikka-control", async ({ payload }) => {
    const { id, tool, args, expires } = payload;
    try {
      const handler = handlers.get(tool);
      if (!handler) throw Error("Command unavailable in this version of Clikka Desktop.");
      if (!(await nativeInvoke<boolean>("local_pending", { id })) || Date.now() >= expires) throw Error("Command expired.");
      const result = await handler(args);
      await nativeInvoke("local_reply", { id, result: result ?? { ok: true }, error: null });
    } catch (error) {
      await nativeInvoke("local_reply", { id, result: null, error: error instanceof Error ? error.message : String(error) });
    }
  });
}

export async function deviceCommand(action: "read" | "apply" | "update", args: Record<string, unknown>) {
  const usb = (await discoverDevices()).find(device => device.id === args.port);
  if (!usb) throw Error("Select a connected USB device from list_devices.");
  const transport = await SerialTransport.connect(await usb.open(), () => {});
  const session = new DeviceSession(transport);
  try {
    const status = await session.refresh();
    if (action !== "read" && args.deviceId !== status.deviceId) throw Error("The connected device changed. Read it again.");
    if (!status.recoveryRequired) await session.read();
    if (action === "update") {
      await session.openUpdateSession();
      return { requested: true };
    }
    if (action === "apply") {
      const config = checkedConfig(args.config);
      const edits = args.secrets as Partial<Secrets>;
      const secrets: Secrets = {
        wifi: edits.wifi ?? config.wifi.map(({ ssid }) => ({ ssid, op: "keep" })),
        pairs: keepPairs(config),
      };
      if (edits.radioKey) {
        const edit = edits.radioKey;
        secrets.radioKey = radioKeyEdit(edit.op, edit.op === "replace" ? edit.value : "");
      }
      const current = await session.begin();
      if (config.revision !== current.revision) throw Error("Device settings changed. Read the device again.");
      await session.apply(config, secrets);
      await session.refresh();
    }
    const safe = structuredClone(session.status);
    if (safe?.cloud) delete safe.cloud.pairingCode;
    return { status: safe, config: session.config, removedLegacyActions: session.removedLegacyActions || undefined };
  } finally {
    try { if (session.session) await session.cancel(); }
    finally { await transport.disconnect(); }
  }
}
