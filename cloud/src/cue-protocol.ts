// Hardware clicks carry the LoRa transmitter, boot and packet sequence in fixed-width hex.
export function validIdempotencyKey(key: unknown, transmitterId: unknown): key is string {
  if (typeof key !== "string" || !/^[0-9a-f]{12}:[0-9a-f]{8}:[0-9a-f]{8}$/.test(key)) return false;
  const [id, boot, sequence] = key.split(":");
  return id === transmitterId && id !== "000000000000" && boot !== "00000000" && sequence !== "00000000";
}

export function cueProtocol(request: Request): string | undefined {
  const offered = request.headers.get("Sec-WebSocket-Protocol")?.split(",").map(value => value.trim());
  return offered?.find(value => value === "clikka.v1" || value === "uberclicker.v1");
}

export function cueProtocolHeaders(request: Request): Record<string, string> {
  const protocol = cueProtocol(request);
  return protocol ? { "Sec-WebSocket-Protocol": protocol } : {};
}
