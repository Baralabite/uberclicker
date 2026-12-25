import { deviceIdentity, validTransmitterId, type DeviceIdentity } from "./device-identity.js";

export const LAN_SERVICE = "clikka";
export const LAN_FRAME_LIMIT = 512;
export type LanIdentity = DeviceIdentity & { v: 1 };
export type LanFrame = LanIdentity & (
  { type: "hello" } |
  { type: "cue"; button: "previous" | "next"; idempotencyKey: string }
);

export function lanKey(key: unknown, id: string): key is string {
  if (typeof key !== "string" || !validTransmitterId(id) || /^0+$/.test(id)) return false;
  const [sender, boot, sequence, extra] = key.split(":");
  const validCounter = (value: string) => /^[a-f0-9]{8}$/.test(value) && value !== "00000000";
  return sender === id && validCounter(boot) && validCounter(sequence) && extra === undefined;
}

export function lanFrame(text: string, expectedId: string): LanFrame | undefined {
  try {
    const frame = JSON.parse(text);
    if (!frame || frame.v !== 1) return;
    const identity = deviceIdentity(frame);
    if (!identity || identity.transmitterId !== expectedId) return;
    if (frame.type === "hello") return { ...identity, v: 1, type: "hello" };
    if (frame.type === "cue" && ["previous", "next"].includes(frame.button) && lanKey(frame.idempotencyKey, expectedId))
      return { ...identity, v: 1, type: "cue", button: frame.button, idempotencyKey: frame.idempotencyKey };
  } catch { /* Invalid lines are never cues. */ }
}
