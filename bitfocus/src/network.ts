import { deviceIdentity, type DeviceIdentity } from "../../contracts/device-identity.js";
import { isKeyedOscAddress, keyedOscAddresses } from "../../contracts/keyed-osc.js";
import { createSocket } from "node:dgram";
import { createServer, isIPv4, type Socket } from "node:net";
import type { Cue } from "../../app/src/manual-client.js";

export interface NetworkConfig {
  source: "osc" | "udp" | "tcp" | "companion";
  port: number;
  sender: string;
  group: string;
  previous: string;
  next: string;
  previousAddress: string;
  nextAddress: string;
}

export type Receive = (button: Cue["button"], sender: string, identity?: Partial<DeviceIdentity>) => boolean;

function oscPrefix(address: string) {
  if (!/^\/[a-zA-Z0-9/_-]{0,63}$/.test(address)) throw Error("Check the two OSC addresses.");
  const padded = Buffer.alloc((address.length + 4) & ~3);
  padded.write(address);
  return Buffer.concat([padded, Buffer.from(",i\0\0")]);
}

function oscText(data: Buffer, offset: number) {
  const end = data.indexOf(0, offset);
  if (end < 0) return;
  const next = (end + 4) & ~3;
  if (next > data.length || data.subarray(end, next).some(byte => byte !== 0)) return;
  const value = data.toString("utf8", offset, end);
  if (!Buffer.from(value).equals(data.subarray(offset, end))) return;
  return { value, next };
}

function oscIdentity(data: Buffer, offset: number): DeviceIdentity | undefined {
  const id = oscText(data, offset);
  if (!id) return;
  const name = oscText(data, id.next);
  if (!name || name.next !== data.length) return;
  return deviceIdentity({ transmitterId: id.value, transmitterName: name.value });
}

// Identified cues are single OSC messages, so a remote ID cannot be accidentally
// associated with another device's click on the same network.
export function identifiedCue(data: Buffer): { button: Cue["button"]; identity: DeviceIdentity } | undefined {
  const address = oscText(data, 0);
  if (!address || !["/clikka/previous", "/clikka/next"].includes(address.value)) return;
  const types = oscText(data, address.next);
  if (!types || types.value !== ",iss" || types.next + 4 > data.length || data.readInt32BE(types.next) !== 1) return;
  const identity = oscIdentity(data, types.next + 4);
  if (identity) return { button: address.value === "/clikka/next" ? "next" : "previous", identity };
}

export function keyedCue(data: Buffer): { address: string; key: string; identity?: DeviceIdentity } | undefined {
  const address = oscText(data, 0);
  if (!address || !isKeyedOscAddress(address.value)) return;
  const types = oscText(data, address.next);
  if (!types || ![",s", ",sss"].includes(types.value)) return;
  const key = oscText(data, types.next);
  if (!key || !/^[!-~]{1,128}$/.test(key.value)) return;
  if (types.value === ",s") {
    if (key.next === data.length) return { address: address.value, key: key.value };
    return;
  }
  const identity = oscIdentity(data, key.next);
  if (identity) return { address: address.value, key: key.value, identity };
}

function payload(value: string, tcp: boolean) {
  if (!value || Buffer.byteLength(value) > 128 || (tcp && /[\r\n]/.test(value))) {
    throw Error("Use 1–128 bytes per payload and omit TCP line breaks.");
  }
  return Buffer.from(value);
}

export function decoder(config: NetworkConfig) {
  const forwarded = config.source === "companion";
  const osc = config.source === "osc" || forwarded;
  const previousAddress = forwarded ? "/clikka/previous" : config.previousAddress;
  const nextAddress = forwarded ? "/clikka/next" : config.nextAddress;
  const previous = osc ? oscPrefix(previousAddress) : payload(config.previous, config.source === "tcp");
  const next = osc ? oscPrefix(nextAddress) : payload(config.next, config.source === "tcp");
  if (previous.equals(next)) throw Error("Previous and Next must have distinct mappings.");
  return (data: Buffer): Cue["button"] | undefined => {
    if (osc) {
      // Firmware appends exactly one big-endian int32 from the action's MIDI value.
      if (data.length < 12) return;
      const argument = data.readUInt32BE(data.length - 4);
      if (forwarded ? argument !== 1 : argument > 127) return;
      data = data.subarray(0, -4);
    }
    if (data.equals(previous) && !(osc && isKeyedOscAddress(previousAddress))) return "previous";
    if (data.equals(next) && !(osc && isKeyedOscAddress(nextAddress))) return "next";
  };
}

export function listen(config: NetworkConfig, receive: Receive, status: (ok: boolean, message: string) => void,
  recentKeys = new Map<string, number>()) {
  const { port, source, sender, group } = config;
  if (!["osc", "udp", "tcp", "companion"].includes(source)) throw Error("Select a cue input.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Choose a port from 1 to 65535.");
  if (sender && !isIPv4(sender)) throw Error("Enter the clicker's IPv4 address or leave it blank.");
  const decode = decoder(config);
  let stopped = false;
  const deliver = (data: Buffer, ip: string) => {
    if (stopped || (sender && ip !== sender)) return;
    const keyed = source === "companion" || source === "osc" ? keyedCue(data) : undefined;
    if (keyed) {
      const next = source === "companion" ? keyedOscAddresses.next : config.nextAddress;
      const previous = source === "companion" ? keyedOscAddresses.previous : config.previousAddress;
      // Existing custom OSC mappings may still use the direct Bitfocus setup addresses.
      const legacyAddress = keyed.address.slice(0, -4);
      const button = keyed.address === next ? "next" : keyed.address === previous ? "previous" :
        legacyAddress === next ? "next" : legacyAddress === previous ? "previous" : undefined;
      if (!button) return;
      const now = performance.now();
      for (const [key, at] of recentKeys) {
        if (now - at <= 30_000) break;
        recentKeys.delete(key);
      }
      if (recentKeys.has(keyed.key) || recentKeys.size >= 4096) return;
      recentKeys.set(keyed.key, now);
      receive(button, ip, keyed.identity);
      return;
    }
    const identified = source === "companion" || source === "osc" ? identifiedCue(data) : undefined;
    if (identified) {
      const address = "/clikka/" + identified.button;
      const button = source === "companion" ? identified.button :
        address === config.nextAddress ? "next" : address === config.previousAddress ? "previous" : undefined;
      if (button) receive(button, ip, identified.identity);
      return;
    }
    const button = decode(data);
    if (button) receive(button, ip);
  };
  const ready = () => {
    if (!stopped) status(true, "Listening on port " + port);
  };
  const failed = (error: NodeJS.ErrnoException) => {
    if (!stopped) status(false, "Cannot listen on port " + port + " (" + (error.code || "network error") + ")");
  };

  if (source === "tcp") {
    const clients = new Set<Socket>();
    const server = createServer((client) => {
      const ip = client.remoteAddress;
      if (stopped || !ip || (sender && sender !== ip)) return void client.destroy();
      clients.add(client);
      const deadline = setTimeout(() => client.destroy(), 750);
      client.on("close", () => {
        clearTimeout(deadline);
        clients.delete(client);
      });
      client.on("error", () => client.destroy());
      let frame = Buffer.alloc(0);
      client.on("data", (chunk: Buffer) => {
        if (client.destroyed || frame.length + chunk.length > 129) return void client.destroy();
        frame = Buffer.concat([frame, chunk]);
        const end = frame.indexOf(10);
        if (end < 0) return;
        client.destroy();
        if (end === frame.length - 1) deliver(frame.subarray(0, end), ip);
      });
    });
    server.maxConnections = 32;
    server.on("error", failed);
    server.listen(port, "0.0.0.0", () => stopped ? server.close() : ready());
    return () => {
      stopped = true;
      server.close();
      for (const client of clients) client.destroy();
    };
  }

  const multicast = source === "companion" ? "" : group;
  if (multicast && (!isIPv4(multicast) || Number(multicast.split(".")[0]) < 224 || Number(multicast.split(".")[0]) > 239)) {
    throw Error("Enter an IPv4 multicast group (224–239) or leave it blank.");
  }
  const socket = createSocket("udp4");
  socket.on("error", failed);
  socket.on("message", (data, remote) => deliver(data, remote.address));
  socket.bind(port, "0.0.0.0", () => {
    if (stopped) return;
    try {
      if (multicast) socket.addMembership(multicast);
      ready();
    } catch (error) {
      failed(error as NodeJS.ErrnoException);
      socket.close();
    }
  });
  return () => {
    stopped = true;
    try { socket.close(); } catch { /* A failed bind or membership may have closed it already. */ }
  };
}
