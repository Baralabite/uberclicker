/** Stable public remote identity, independent of channel, pairing code and credentials. */
export type DeviceIdentity = { transmitterId: string; transmitterName: string };

export function validTransmitterId(value: unknown): value is string {
  return typeof value === "string" && /^(?:[a-f0-9]{12}|[a-f0-9]{32})$/.test(value);
}

export function validTransmitterName(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !/[\u0000-\u001f\u007f]/.test(value) && new TextEncoder().encode(value).length <= 80;
}

export function deviceIdentity(value: { transmitterId?: unknown; transmitterName?: unknown }): DeviceIdentity | undefined {
  if (validTransmitterId(value.transmitterId) && validTransmitterName(value.transmitterName)) {
    return { transmitterId: value.transmitterId, transmitterName: value.transmitterName };
  }
}
