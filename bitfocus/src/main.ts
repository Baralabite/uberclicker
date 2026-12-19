import { combineRgb, InstanceBase, InstanceStatus, runEntrypoint } from "@companion-module/base";
import { listenCloud, SignIn, validListener, type Listener } from "./cloud.js";
import { fields, type Config, type Secrets } from "./config.js";
import { listen, type Receive } from "./network.js";

class Clikka extends InstanceBase<Config, Secrets> {
  private config!: Config;
  private listener?: Listener;
  private signIn?: SignIn;
  private expiry?: NodeJS.Timeout;
  private stop?: () => void;
  private paused = false;
  private listening = false;
  private sequence = 0;
  private revision = 0;
  private devices = new Map<string, string>();

  getConfigFields() {
    return fields(this.signIn?.channels ?? (this.listener ? [this.listener] : []));
  }

  async init(config: Config, _first: boolean, secrets: Secrets) {
    this.setVariableDefinitions([
      { variableId: "next_id", name: "Next cue ID (trigger on change)" },
      { variableId: "previous_id", name: "Previous cue ID (trigger on change)" },
      { variableId: "last_cue", name: "Last cue" },
      { variableId: "sender", name: "Last channel or sender IP" },
      { variableId: "sender_id", name: "Last remote device ID" },
      { variableId: "sender_name", name: "Last remote device name" },
      { variableId: "remote_devices", name: "Remote devices seen (name and ID)" },
      { variableId: "listening", name: "Listening" },
    ]);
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
    this.devices.clear();
    this.setVariableValues({ sender_id: "", sender_name: "", remote_devices: "" });
    const email = config.email?.trim().toLowerCase() ?? "";
    const otp = interactive ? secrets.otp?.trim() : undefined;
    this.config = { ...config, email, sendCode: false, forget: false };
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

  private receive: Receive = (button, sender, identity) => {
    if (!this.listening) return false;
    // Only update the directional variable for real cues, including consecutive identical presses.
    const id = identity?.transmitterId ?? "";
    const name = identity?.transmitterName ?? "";
    if (id) {
      // Keep the most recently seen name for each remote, including renamed devices.
      this.devices.delete(id);
      this.devices.set(id, name);
      if (this.devices.size > 128) this.devices.delete(this.devices.keys().next().value!);
    }
    this.setVariableValues({
      last_cue: button, sender, sender_id: id, sender_name: name,
      remote_devices: [...this.devices].map(([id, name]) => name ? name + " (" + id + ")" : id).join("\n"),
      [button + "_id"]: ++this.sequence,
    });
    return true;
  };

  private start() {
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
        this.stop = listen(this.config, this.receive, status);
      }
    } catch (error) {
      this.report(InstanceStatus.BadConfig, (error as Error).message);
    }
  }

  private disconnect() {
    this.listening = false;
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
  }
}

runEntrypoint(Clikka, []);
