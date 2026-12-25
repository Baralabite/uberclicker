import { Bonjour, type Service } from "bonjour-service";
import { createConnection, isIPv4, type Socket } from "node:net";
import { deviceIdentity, validTransmitterId, type DeviceIdentity } from "../../contracts/device-identity.js";
import { LAN_FRAME_LIMIT, LAN_SERVICE, lanFrame } from "../../contracts/lan-cues.js";
import type { Receive } from "./network.js";

type Remote = DeviceIdentity & { address: string; port: number; seen: number };
type Peer = { socket: Socket; ready: boolean; address: string; port: number };

export class LanReceiver {
  private readonly bonjour: Bonjour;
  private browser?: ReturnType<Bonjour["find"]>;
  private readonly scanTimer: NodeJS.Timeout;
  private readonly timer: NodeJS.Timeout;
  private readonly remotes = new Map<string, Remote>();
  private readonly peers = new Map<string, Peer>();
  private selected = new Set<string>();
  private paused = false;
  private closed = false;

  constructor(private receive: Receive, private status: (ok: boolean, message: string) => void,
    private recent: Map<string, number>) {
    this.bonjour = new Bonjour({}, () => { if (!this.closed) this.status(false, "LAN discovery unavailable"); });
    this.scan();
    // A fresh browser also resolves a saved device after its Wi-Fi address changes.
    this.scanTimer = setInterval(() => this.scan(), 10_000);
    this.timer = setInterval(() => this.reconcile(), 1000);
  }

  private scan() {
    this.browser?.stop();
    this.browser = this.bonjour.find({ type: LAN_SERVICE, protocol: "tcp" }, this.discovered);
    this.browser.on("txt-update", this.discovered);
    this.browser.on("srv-update", this.discovered);
    this.browser.on("down", service => {
      const id = service.txt?.id;
      if (typeof id === "string") {
        this.remotes.delete(id);
        this.reconcile();
      }
    });
  }

  private discovered = (service: Service) => {
    if (this.closed || String(service.txt?.v) !== "1") return;
    const identity = deviceIdentity({ transmitterId: service.txt?.id, transmitterName: service.txt?.name });
    const address = service.addresses?.find(isIPv4);
    if (!identity || !address || !Number.isInteger(service.port) || service.port < 1 || service.port > 65535) return;
    if (!this.remotes.has(identity.transmitterId) && this.remotes.size >= 128) return;
    this.remotes.set(identity.transmitterId, { ...identity, address, port: service.port, seen: Date.now() });
    this.reconcile();
  };

  choices() {
    return [...this.remotes.values()].map(({ transmitterId, transmitterName }) => ({ id: transmitterId, label: transmitterName + " (" + transmitterId.slice(-6) + ")" }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  configure(ids: unknown, paused: boolean) {
    this.selected = new Set(Array.isArray(ids) ? ids.filter(validTransmitterId).slice(0, 32) : []);
    this.paused = paused;
    this.reconcile();
  }

  private reconcile() {
    for (const [id, remote] of this.remotes) {
      if (Date.now() - remote.seen > 30_000 && !this.peers.get(id)?.ready) this.remotes.delete(id);
    }
    for (const [id, peer] of this.peers) {
      const remote = this.remotes.get(id);
      if (this.paused || !this.selected.has(id) || !remote || remote.address !== peer.address || remote.port !== peer.port) this.drop(id, peer);
    }
    if (!this.paused) {
      for (const id of this.selected) {
        const remote = this.remotes.get(id);
        if (remote && !this.peers.has(id)) this.connect(remote);
      }
    }
    this.report();
  }

  private report() {
    if (this.closed) return;
    const connected = [...this.peers.values()].filter(peer => peer.ready).length;
    if (this.paused) return this.status(true, "Paused");
    if (!this.selected.size) return this.status(false, "Reopen the connection and select discovered LAN remotes");
    this.status(connected > 0, connected + "/" + this.selected.size + " LAN remotes connected");
  }

  private drop(id: string, peer: Peer) {
    if (this.peers.get(id) === peer) this.peers.delete(id);
    peer.socket.destroy();
  }

  private connect(remote: Remote) {
    const id = remote.transmitterId;
    const socket = createConnection({ host: remote.address, port: remote.port });
    const peer: Peer = { socket, ready: false, address: remote.address, port: remote.port };
    this.peers.set(id, peer);
    socket.setNoDelay(true);
    socket.setTimeout(15_000);
    socket.on("timeout", () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      this.drop(id, peer);
      this.report();
    });
    let buffer = Buffer.alloc(0);
    socket.on("data", data => {
      if (this.peers.get(id) !== peer || this.paused) return;
      buffer = Buffer.concat([buffer, data]);
      let newline: number;
      while ((newline = buffer.indexOf(10)) >= 0) {
        if (newline > LAN_FRAME_LIMIT) return void socket.destroy();
        const bytes = buffer.subarray(0, newline);
        buffer = buffer.subarray(newline + 1);
        const text = bytes.toString("utf8");
        const message = Buffer.from(text).equals(bytes) ? lanFrame(text, id) : undefined;
        if (!message) return void socket.destroy();
        if (message.type === "hello") {
          if (!peer.ready) { peer.ready = true; this.report(); }
        } else {
          if (!peer.ready) return void socket.destroy();
          const now = performance.now();
          for (const [key, at] of this.recent) {
            if (now - at <= 30_000) break;
            this.recent.delete(key);
          }
          if (!this.recent.has(message.idempotencyKey) && this.recent.size < 4096) {
            this.recent.set(message.idempotencyKey, now);
            this.receive(message.button, remote.address, message);
          }
        }
      }
      if (buffer.length > LAN_FRAME_LIMIT) socket.destroy();
    });
  }

  close() {
    this.closed = true;
    this.paused = true;
    clearInterval(this.timer);
    clearInterval(this.scanTimer);
    this.browser?.stop();
    this.bonjour.destroy();
    for (const [id, peer] of this.peers) this.drop(id, peer);
  }
}
