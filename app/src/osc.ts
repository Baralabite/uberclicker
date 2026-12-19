import type { DeviceIdentity } from "../../contracts/device-identity";
import { isBitfocusOscAddress, isKeyedOscAddress } from "../../contracts/keyed-osc";
import { desktop, nativeCue, nativeInvoke, type OscPacket } from "./native";

export type Cue = "next" | "previous";
type Command = { address: string; argument: string };
export type Endpoint = { host: string; port: number; next: Command; previous: Command };

export function newEndpoint(): Endpoint {
  return { host: "", port: 8000, next: { address: "/next", argument: "1" }, previous: { address: "/previous", argument: "1" } };
}

function oscString(text: string) {
  const bytes = Array.from(new TextEncoder().encode(text));
  // Include the NUL terminator even if the string already fills a word.
  return bytes.concat(Array(4 - bytes.length % 4).fill(0));
}

export function encodeOsc({ address, argument }: Command) {
  if (typeof address !== "string" || !/^\/[a-zA-Z0-9_.\/-]{1,63}$/.test(address))
    throw Error("Enter an OSC address such as /next. Use letters, digits, dots, slashes, hyphens or underscores.");
  if (typeof argument !== "string" || !/^[ -~]{0,128}$/.test(argument))
    throw Error("Use up to 128 printable ASCII characters for the value.");
  const bytes = oscString(address);
  if (!argument) return bytes.concat(oscString(","));
  const data = new DataView(new ArrayBuffer(4));
  if (/^[+-]?\d+$/.test(argument)) {
    const value = Number(argument);
    if (value < -2147483648 || value > 2147483647) throw Error("Enter a signed 32-bit integer.");
    data.setInt32(0, value);
    bytes.push(...oscString(",i"));
  } else if (/^[+-]?(?:\d+\.\d*|\.\d+)$/.test(argument)) {
    const value = Math.fround(Number(argument));
    if (!Number.isFinite(value)) throw Error("That decimal is too large for OSC.");
    data.setFloat32(0, value);
    bytes.push(...oscString(",f"));
  } else return bytes.concat(oscString(",s"), oscString(argument));
  return bytes.concat(Array.from(new Uint8Array(data.buffer)));
}

export function validateEndpoint(endpoint: Endpoint) {
  const { host, port, next, previous } = endpoint;
  if (typeof host !== "string" || (host !== "localhost" && (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)
    || host.split(".").some(part => Number(part) > 255 || /^0\d/.test(part)))))
    throw Error("Enter an IPv4 address such as 192.168.1.50 or localhost.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Enter a UDP port from 1 to 65535.");
  encodeOsc(next);
  encodeOsc(previous);
}

function sendPacket(packet: OscPacket) {
  return desktop ? nativeInvoke<void>("send_osc", packet) : nativeCue.send(packet);
}

function isBitfocusCommand(command: Command) {
  return command.argument === "1" && isBitfocusOscAddress(command.address);
}

export function encodeRemoteOsc(command: Command, identity?: DeviceIdentity, pressKey?: string) {
  const bitfocus = isBitfocusCommand(command);
  if (bitfocus || isKeyedOscAddress(command.address)) {
    if (!pressKey) throw Error("The cue needs an idempotency key.");
    const address = bitfocus ? command.address + "/key" : command.address;
    if (bitfocus && identity) {
      return oscString(address).concat(oscString(",sss"), oscString(pressKey),
        oscString(identity.transmitterId), oscString(identity.transmitterName));
    }
    return oscString(address).concat(oscString(",s"), oscString(pressKey));
  }
  return encodeOsc(command);
}

export async function sendOsc(endpoints: Endpoint[], cue: Cue, send = sendPacket, identity?: DeviceIdentity) {
  const key = endpoints.some(endpoint => isBitfocusCommand(endpoint[cue]) || isKeyedOscAddress(endpoint[cue].address))
    ? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("") + ":1"
    : undefined;
  const results = await Promise.allSettled(endpoints.map(endpoint => send({
    host: endpoint.host === "localhost" ? "127.0.0.1" : endpoint.host,
    port: endpoint.port, bytes: encodeRemoteOsc(endpoint[cue], identity, key),
  })));
  const failed = results.filter(result => result.status === "rejected").length;
  if (failed) {
    const target = results.length === 1 ? endpoints[0].host : `${failed} of ${results.length} endpoints`;
    throw Error(`Couldn’t send OSC to ${target}. Check the IP address and local network access.`);
  }
}
