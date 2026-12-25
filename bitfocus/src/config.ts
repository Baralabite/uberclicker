import type { SomeCompanionConfigField } from "@companion-module/base";
import type { Channel, Listener } from "./cloud.js";
import type { NetworkConfig } from "./network.js";

export type Config = (NetworkConfig | { source: "cloud" } | { source: "lan" }) & {
  email: string;
  sendCode: boolean;
  channel: string;
  forget: boolean;
  lanRemotes?: string[];
};

export interface Secrets {
  otp?: string;
  listener?: Listener;
}

export function fields(channels: Channel[], lanRemotes: { id: string; label: string }[] = []): SomeCompanionConfigField[] {
  const cloud = "$(options:source) == 'cloud'";
  const network = "$(options:source) != 'cloud' && $(options:source) != 'lan'";
  const lan = "$(options:source) == 'lan'";
  const raw = "$(options:source) == 'udp' || $(options:source) == 'tcp'";
  const osc = "$(options:source) == 'osc'";
  return [
    {
      id: "source", type: "dropdown", label: "Cue input", width: 12, default: "cloud",
      choices: [
        { id: "cloud", label: "Clikka Cloud" },
        { id: "lan", label: "Clikka LAN channel (free)" },
        { id: "companion", label: "Clikka remote / Companion (identified OSC)" },
        { id: "osc", label: "OSC over UDP" },
        { id: "udp", label: "Raw UDP" },
        { id: "tcp", label: "TCP" },
      ],
    },
    { id: "email", type: "textinput", label: "Clikka account email", width: 8, default: "", isVisibleExpression: cloud },
    { id: "sendCode", type: "checkbox", label: "Email me a code on save", width: 4, default: false, isVisibleExpression: cloud },
    {
      id: "otp", type: "secret-text", label: "Six-digit sign-in code", width: 6, isVisibleExpression: cloud,
      description: "Save with the email option checked. Reopen this connection, enter the code and save again.",
    },
    {
      id: "channel", type: "dropdown", label: "Cloud channel", width: 6, default: "", isVisibleExpression: cloud,
      choices: [{ id: "", label: "Select after sign-in" }, ...channels.map(({ id, name }) => ({
        id, label: name + " (" + id.slice(-6) + ")",
      }))],
    },
    { id: "forget", type: "checkbox", label: "Forget saved channel on save", width: 12, default: false, isVisibleExpression: cloud },
    { id: "lanRemotes", type: "multidropdown", label: "Discovered LAN remotes", width: 12, default: [],
      choices: lanRemotes, maxSelection: 32, isVisibleExpression: lan,
    },
    { id: "lanHint", type: "static-text", label: "LAN discovery", width: 12,
      value: "Enable LAN mode on your remotes, then save and reopen this connection to refresh the list. Choose the devices you want to use and save again.",
      isVisibleExpression: lan },
    { id: "port", type: "number", label: "Listen port", width: 4, min: 1, max: 65535, default: 8000, isVisibleExpression: network },
    { id: "sender", type: "textinput", label: "Only accept this sender IPv4 (optional)", width: 8, default: "", isVisibleExpression: network },
    {
      id: "group", type: "textinput", label: "IPv4 multicast group (leave blank for unicast)", width: 12,
      default: "", isVisibleExpression: "$(options:source) == 'osc' || $(options:source) == 'udp'",
    },
    { id: "previousAddress", type: "textinput", label: "Previous OSC address", width: 6, default: "/previous", isVisibleExpression: osc },
    { id: "nextAddress", type: "textinput", label: "Next OSC address", width: 6, default: "/next", isVisibleExpression: osc },
    { id: "previous", type: "textinput", label: "Previous payload", width: 6, default: "previous", isVisibleExpression: raw },
    { id: "next", type: "textinput", label: "Next payload", width: 6, default: "next", isVisibleExpression: raw },
  ];
}
