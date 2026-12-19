import WebSocket from "ws";
import { ManualClient } from "../../app/src/manual-client.js";
import { validTransmitterId } from "../../contracts/device-identity.js";
import type { Receive } from "./network.js";

const origin = "https://app.clikka.org";
const cookieName = "__Secure-better-auth.session_token";
const roomPattern = /^[0-9a-f]{32}$/;

export interface Channel {
  id: string;
  name: string;
}

export interface Listener extends Channel {
  email: string;
  token: string;
}

export interface BatteryReading {
  id: string;
  transmitterId: string;
  name: string;
  batteryPercent: number | null;
}

export function validListener(listener?: Listener): listener is Listener {
  return !!listener && roomPattern.test(listener.id) && /^[0-9a-f]{64}$/.test(listener.token);
}

function validBatteryReading(value: unknown): value is BatteryReading {
  if (!value || typeof value !== "object") return false;
  const { id, transmitterId, name, batteryPercent } = value as Partial<BatteryReading>;
  return typeof id === "string" && roomPattern.test(id) && validTransmitterId(transmitterId) &&
    typeof name === "string" && (batteryPercent === null ||
      (typeof batteryPercent === "number" && Number.isInteger(batteryPercent) && batteryPercent >= 0 && batteryPercent <= 100));
}

export function batteryForSender(readings: BatteryReading[], senderId?: string): number | "" {
  const matches = senderId === undefined ? readings : readings.filter(device => device.transmitterId === senderId);
  return matches.length === 1 ? matches[0].batteryPercent ?? "" : "";
}

export function listenBatteries(listener: Listener, update: (readings?: BatteryReading[]) => void, request = fetch) {
  const url = "https://api.clikka.org/v1/rooms/" + listener.id + "/batteries";
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  async function poll() {
    let readings: BatteryReading[] | undefined;
    try {
      const response = await request(url, {
        headers: { Authorization: "Bearer " + listener.token },
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw Error("Battery readings unavailable");
      const data = await response.json() as { v?: unknown; room?: unknown; devices?: unknown } | null;
      if (data?.v !== 1 || data.room !== listener.id || !Array.isArray(data.devices) ||
          !data.devices.every(validBatteryReading) || new Set(data.devices.map(device => device.id)).size !== data.devices.length) {
        throw Error("Invalid battery readings");
      }
      readings = data.devices;
    } catch { /* Battery telemetry is independent of the cue connection. */ }
    if (controller.signal.aborted) return;
    timer = setTimeout(poll, 60000);
    update(readings);
  }
  void poll();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}

// Only keep the account session while the user is choosing a channel.
export class SignIn {
  private cookie = "";
  channels: Channel[] = [];

  constructor(readonly email: string, private request = fetch) {}

  private async api(path: string, body?: object) {
    const response = await this.request(origin + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Origin: origin,
        ...(body && { "Content-Type": "application/json" }),
        ...(this.cookie && { Cookie: this.cookie }),
      },
      body: body && JSON.stringify(body),
    }).catch(() => { throw Error("Could not reach Clikka Cloud. Check the connection and try again."); });
    for (const value of response.headers.getSetCookie()) {
      if (value.startsWith(cookieName + "=")) this.cookie = value.split(";")[0];
    }
    if (response.status === 429) throw Error("Too many requests. Try again in a minute.");
    if (!response.ok) {
      if (path.endsWith("/email-otp")) throw Error("Check the six-digit code or request a new one.");
      throw Error("Clikka Cloud request failed (" + response.status + "). Check account access and try again.");
    }
    return response;
  }

  async sendCode() {
    await this.api("/api/auth/email-otp/send-verification-otp", { email: this.email, type: "sign-in" });
  }

  async verify(otp: string) {
    if (!/^\d{6}$/.test(otp)) throw Error("Enter the six-digit code from Clikka.");
    await this.api("/api/auth/sign-in/email-otp", { email: this.email, otp });
    if (!this.cookie) throw Error("Clikka did not return a session. Request a new code.");
    const account = await (await this.api("/api/account")).json();
    this.channels = account.rooms
      .filter((room: Channel & { status: string; revoked: number }) =>
        !room.revoked && room.status === "active" && roomPattern.test(room.id))
      .map(({ id, name }: Channel) => ({ id, name }));
    if (!this.channels.length) throw Error("No active channels. Create or activate a channel in Clikka first.");
  }

  async listener(id: string): Promise<Listener> {
    const channel = this.channels.find((item) => item.id === id);
    if (!channel) throw Error("Select an active channel.");
    const data = await (await this.api("/api/rooms/" + id + "/listener", {})).json();
    const listener = { ...channel, email: this.email, token: data.clientToken };
    if (data.v !== 1 || data.room !== id || !validListener(listener)) throw Error("Invalid channel credentials.");
    return listener;
  }

  close() {
    if (this.cookie) void this.api("/api/auth/sign-out", {}).catch(() => {});
    this.cookie = "";
    this.channels = [];
  }
}

export function listenCloud(listener: Listener, receive: Receive, status: (ok: boolean, message: string) => void) {
  const url = "wss://api.clikka.org/v1/rooms/" + listener.id + "/client";
  let retry: NodeJS.Timeout | undefined;
  let handshake: NodeJS.Timeout | undefined;
  let delay = 1000;
  let stopped = false;
  let starting = false;
  const client = new ManualClient(
    (connected, message) => {
      // connect() synchronously resets its previous socket before starting the handshake.
      if (stopped || starting) return;
      clearTimeout(handshake);
      if (connected) {
        delay = 1000;
        status(true, "Listening to " + listener.name);
      } else {
        status(false, message);
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000);
      }
    },
    (button, cue) => receive(button, listener.name, { transmitterId: cue.transmitterId, transmitterName: cue.transmitterName }),
    (endpoint) => new WebSocket(endpoint, {
      headers: { Authorization: "Bearer " + listener.token },
      maxPayload: 2048,
      handshakeTimeout: 10000,
    }) as unknown as globalThis.WebSocket,
  );
  function connect() {
    starting = true;
    client.connect(url);
    starting = false;
    handshake = setTimeout(() => client.disconnect("Channel did not arm. Retrying…"), 12000);
  }
  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(handshake);
    client.disconnect();
  };
}
