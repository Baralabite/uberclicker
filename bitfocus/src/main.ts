import { combineRgb, InstanceBase, InstanceStatus, runEntrypoint } from "@companion-module/base";
import { batteryForSender, listenBatteries, listenCloud, SignIn, validListener, type BatteryReading, type Listener } from "./cloud.js";
import { fields, type Config, type Secrets } from "./config.js";
import { listen, type Receive } from "./network.js";
import { LanReceiver } from "./lan.js";
import { validTransmitterId } from "../../contracts/device-identity.js";

const cueVariables = [
  { variableId: "next_id", name: "Next cue ID (trigger on change)" },
  { variableId: "previous_id", name: "Previous cue ID (trigger on change)" },
  { variableId: "last_cue", name: "Last cue" },
  { variableId: "sender", name: "Last channel or sender IP" },
  { variableId: "sender_id", name: "Last remote device ID" },
  { variableId: "sender_name", name: "Last remote device name" },
  { variableId: "remote_devices", name: "Remote devices seen (name and ID)" },
  { variableId: "listening", name: "Listening" },
];

class Clikka extends InstanceBase<Config, Secrets> {
  private config!: Config;
  private listener?: Listener;
  private signIn?: SignIn;
  private expiry?: NodeJS.Timeout;
  private stop?: () => void;
  private stopBatteries?: () => void;
  private paused = false;
  private listening = false;
  private sequence = 0;
  private recentOscKeys = new Map<string, number>();
  private lan?: LanReceiver;
  private revision = 0;
  private devices = new Map<string, string>();
  private batteries: BatteryReading[] = [];
  private lastSenderId?: string;

  getConfigFields() {
    const choices = this.lan?.choices() ?? [];
    for (const id of Array.isArray(this.config?.lanRemotes) ? this.config.lanRemotes.filter(validTransmitterId) : []) {
      if (!choices.some(choice => choice.id === id)) choices.push({ id, label: id + " (offline)" });
    }
    return fields(this.signIn?.channels ?? (this.listener ? [this.listener] : []), choices);
  }

  async init(config: Config, _first: boolean, secrets: Secrets) {
    this.setActionDefinitions({
      pause: { name: "Pause cues", options: [], callback: () => this.pause(true) },
      resume: { name: "Resume cues", options: [], callback: () => this.pause(false) },
      toggle: { name: "Toggle pause", options: [], callback: () => this.pause(!this.paused) },
    });
    this.setFeedbackDefinitions({
      listening: {
        type: "boolean", name: "Listening for cues", options: [],
        defaultStyle: { color: combineRgb(255, 255, 255), bgcolor: combineRgb(0, 110, 65) },
        callback: () => this.listening,
      },
      paused: {
        type: "boolean", name: "Cues paused", options: [],
        defaultStyle: { color: combineRgb(0, 0, 0), bgcolor: combineRgb(255, 175, 0) },
        callback: () => this.paused,
      },
      low_battery: {
        type: "boolean", name: "Cloud clicker low battery",
        defaultStyle: { color: combineRgb(255, 255, 255), bgcolor: combineRgb(166, 59, 44) },
        options: [
          { id: "device", type: "textinput", label: "Remote device ID (blank for any)", default: "" },
          { id: "threshold", type: "number", label: "Battery percentage at or below", default: 20, min: 0, max: 100 },
        ],
        callback: ({ options }) => {
          const id = String(options.device ?? "").trim().toLowerCase();
          return this.batteries.some(device => (!id || device.transmitterId === id || device.id === id) &&
            device.batteryPercent !== null && device.batteryPercent <= Number(options.threshold ?? 20));
        },
      },
    });
    // Loading a saved connection must never send mail or replay a sign-in attempt.
    this.configure(config, secrets ?? {}, false);
  }

  async configUpdated(config: Config, secrets: Secrets) {
    this.configure(config, secrets ?? {}, true);
  }

  private configure(config: Config, secrets: Secrets, interactive: boolean) {
    const revision = ++this.revision;
    this.disconnect();
    if (config.source !== "lan") { this.lan?.close(); this.lan = undefined; }
    this.stopBatteries?.();
    this.stopBatteries = undefined;
    this.devices.clear();
    this.batteries = [];
    this.lastSenderId = undefined;
    const email = config.email?.trim().toLowerCase() ?? "";
    const otp = interactive ? secrets.otp?.trim() : undefined;
    this.config = { ...config, email, sendCode: false, forget: false };
    this.defineVariables();
    this.setVariableValues({ sender_id: "", sender_name: "", remote_devices: "" });
    if (config.source === "cloud") this.publishBatteries();
    else this.checkFeedbacks("low_battery");
    const reset = config.source !== "cloud" || config.forget || (interactive && (config.sendCode || !!otp));
    if (reset || this.signIn?.email !== email) this.endSession();
    this.listener = !reset && validListener(secrets.listener) && secrets.listener.email === email
      ? secrets.listener : undefined;
    if (!this.signIn) this.config.channel = this.listener?.id ?? "";
    if (config.sendCode || config.forget || secrets.otp || secrets.listener !== this.listener ||
        config.channel !== this.config.channel) {
      this.saveConfig(this.config, this.listener ? { listener: this.listener } : {});
    }
    if (config.source !== "cloud" || config.forget || !interactive) return this.start();
    if (config.sendCode || otp || this.signIn) {
      this.report(InstanceStatus.Connecting, "Signing in to Clikka");
      void this.authenticate(revision, config.sendCode, otp).catch((error) => {
        if (revision !== this.revision) return;
        this.endSession();
        this.report(InstanceStatus.AuthenticationFailure, error.message);
      });
    } else {
      this.start();
    }
  }

  private async authenticate(revision: number, sendCode: boolean, otp?: string) {
    const { email, channel } = this.config;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error("Enter your Clikka email address.");
    if (otp || sendCode) {
      const session = new SignIn(email);
      if (!otp) {
        await session.sendCode();
        if (revision === this.revision) this.report(InstanceStatus.Disconnected, "Check your email. Reopen the connection and save the code.");
        return;
      }
      try {
        await session.verify(otp);
      } catch (error) {
        session.close();
        throw error;
      }
      if (revision !== this.revision) return session.close();
      this.signIn = session;
      this.expiry = setTimeout(() => {
        this.endSession();
        this.report(InstanceStatus.Disconnected, "Sign-in expired. Request a new code.");
      }, 600000);
    }
    const session = this.signIn;
    if (!session) return;
    const selected = session.channels.length === 1 ? session.channels[0] :
      !otp && session.channels.find((room) => room.id === channel);
    if (!selected) {
      this.config.channel = "";
      this.saveConfig(this.config, {});
      this.report(InstanceStatus.Disconnected, "Reopen this connection and choose a channel.");
      return;
    }
    const listener = await session.listener(selected.id);
    if (revision !== this.revision || session !== this.signIn) return;
    this.endSession();
    this.listener = listener;
    this.config.channel = listener.id;
    this.saveConfig(this.config, { listener });
    this.start();
  }

  private endSession() {
    clearTimeout(this.expiry);
    this.signIn?.close();
    this.signIn = undefined;
  }

  private report(status: InstanceStatus, message: string) {
    this.listening = status === InstanceStatus.Ok && !this.paused;
    this.setVariableValues({ listening: this.listening });
    this.checkFeedbacks("listening", "paused");
    this.updateStatus(status, message);
  }

  private defineVariables() {
    const definitions = [...cueVariables];
    if (this.config.source === "cloud") {
      definitions.push(
        { variableId: "battery_percent", name: "Battery % (last cue sender or only assigned clicker)" },
        { variableId: "remote_batteries", name: "Remote battery percentages" },
        ...this.batteries.map(device => ({
          variableId: "battery_" + device.id,
          name: `Battery % – ${device.name} (${device.transmitterId})`,
        })),
      );
    }
    this.setVariableDefinitions(definitions);
  }

  private updateBatteries = (readings?: BatteryReading[]) => {
    // Retain the variable definitions through a failed request, but clear unavailable readings.
    const next = readings ?? this.batteries.map(device => ({ ...device, batteryPercent: null }));
    const rosterChanged = next.length !== this.batteries.length || next.some((device, index) => {
      const previous = this.batteries[index];
      return device.id !== previous.id || device.name !== previous.name || device.transmitterId !== previous.transmitterId;
    });
    this.batteries = next;
    if (rosterChanged) this.defineVariables();
    this.publishBatteries();
  };

  private publishBatteries() {
    this.setVariableValues({
      battery_percent: batteryForSender(this.batteries, this.lastSenderId),
      remote_batteries: this.batteries.map(device => `${device.name} (${device.transmitterId}): ${
        device.batteryPercent === null ? "Unknown" : device.batteryPercent + "%"}`).join("\n"),
      ...Object.fromEntries(this.batteries.map(device => ["battery_" + device.id, device.batteryPercent ?? ""])),
    });
    this.checkFeedbacks("low_battery");
  }

  private receive: Receive = (button, sender, identity) => {
    if (!this.listening) return false;
    // Only update the directional variable for real cues, including consecutive identical presses.
    const id = identity?.transmitterId ?? "";
    const name = identity?.transmitterName ?? "";
    this.lastSenderId = id;
    if (id) {
      // Keep the most recently seen name for each remote, including renamed devices.
      this.devices.delete(id);
      this.devices.set(id, name);
      if (this.devices.size > 128) this.devices.delete(this.devices.keys().next().value!);
    }
    this.setVariableValues({
      last_cue: button, sender, sender_id: id, sender_name: name,
      remote_devices: [...this.devices].map(([id, name]) => name ? name + " (" + id + ")" : id).join("\n"),
      ...(this.config.source === "cloud" ? { battery_percent: batteryForSender(this.batteries, id) } : {}),
      [button + "_id"]: ++this.sequence,
    });
    return true;
  };

  private start() {
    if (this.config.source === "cloud" && this.listener?.id === this.config.channel && !this.stopBatteries) {
      this.stopBatteries = listenBatteries(this.listener, this.updateBatteries);
    }
    if (this.config.source === "lan") {
      try {
        this.lan ??= new LanReceiver(this.receive, (ok, message) => {
          if (this.config.source === "lan") this.report(ok ? InstanceStatus.Ok : InstanceStatus.Disconnected, message);
        }, this.recentOscKeys);
        this.lan.configure(this.config.lanRemotes, this.paused);
      } catch (error) { this.report(InstanceStatus.ConnectionFailure, (error as Error).message); }
      return;
    }
    if (this.paused) return this.report(InstanceStatus.Ok, "Paused");
    const status = (ok: boolean, message: string) =>
      this.report(ok ? InstanceStatus.Ok : InstanceStatus.ConnectionFailure, message);
    this.report(InstanceStatus.Connecting, "Connecting");
    try {
      if (this.config.source === "cloud") {
        if (!this.listener || this.listener.id !== this.config.channel) {
          return this.report(InstanceStatus.BadConfig, "Sign in to Clikka Cloud to select a channel.");
        }
        this.stop = listenCloud(this.listener, this.receive, status);
      } else {
        this.stop = listen(this.config, this.receive, status, this.recentOscKeys);
      }
    } catch (error) {
      this.report(InstanceStatus.BadConfig, (error as Error).message);
    }
  }

  private disconnect() {
    this.listening = false;
    this.lan?.configure([], true);
    this.stop?.();
    this.stop = undefined;
  }

  private pause(value: boolean) {
    if (this.paused === value) return;
    this.paused = value;
    this.disconnect();
    this.start();
  }

  async destroy() {
    this.revision++;
    this.endSession();
    this.disconnect();
    this.lan?.close();
    this.lan = undefined;
    this.stopBatteries?.();
  }
}

runEntrypoint(Clikka, []);
