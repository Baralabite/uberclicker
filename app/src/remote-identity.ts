import { deviceIdentity, type DeviceIdentity } from "../../contracts/device-identity";

const key = "clikka_remote_identity_v1";

export function readRemoteIdentity(defaultName: string): DeviceIdentity {
  try {
    const saved = deviceIdentity(JSON.parse(localStorage.getItem(key) || "{}") || {});
    if (saved) return saved;
  } catch { /* Recover missing or invalid preferences. */ }
  const identity = {
    transmitterId: Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join(""),
    transmitterName: defaultName,
  };
  try { saveRemoteIdentity(identity); } catch { /* Keep a usable identity for this session if storage is unavailable. */ }
  return identity;
}

export function saveRemoteIdentity(identity: DeviceIdentity) {
  if (!deviceIdentity(identity)) throw Error("Enter a device name of up to 80 UTF-8 bytes.");
  localStorage.setItem(key, JSON.stringify(identity));
}
