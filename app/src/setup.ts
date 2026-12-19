import type { UsbDevice } from "./usb";
import { SerialTransport } from "./serial";
import {
  DeviceSession,
  keepPairs,
  randomHex,
  radioKeyEdit,
  newAction,
  MAX_ACTIONS,
  type Config,
  type Action,
  type Secrets,
} from "./protocol";
import fixture from "../../contracts/fixtures/config-default.json";

export function mountSetup(root: HTMLDivElement, usb: UsbDevice | undefined, stateChanged: () => void, identify: (name: string) => void) {
const element = (id: string) => root.querySelector<HTMLElement>(`[id="${id}"]`);
let device: DeviceSession | undefined,
  draft: Config | undefined,
  busy = false,
  message = "",
  isError = false;
function selected() { return device!; }
let radioEdit = { op: "keep", value: "" };
let wifiEdits: { op: string; value: string }[] = [];
const preview = !usb && new URLSearchParams(location.search).has("preview");
const escape = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
function input(
  label: string,
  id: string,
  value: unknown,
  type = "text",
  extra = "",
) {
  return `<label>${label}<input id="${id}" type="${type}" value="${escape(value)}" ${extra}></label>`;
}
function select(label: string, id: string, value: unknown, options: string[]) {
  return `<label>${label}<select id="${id}">${options.map((o) => `<option ${o === value ? "selected" : ""} value="${o}">${o.replaceAll("_", " ")}</option>`).join("")}</select></label>`;
}
const commonKeys = new Map([
  [80, "Left Arrow"], [79, "Right Arrow"], [75, "Page Up"], [78, "Page Down"],
  [82, "Up Arrow"], [81, "Down Arrow"], [44, "Space"], [40, "Enter"],
  [41, "Escape"], [42, "Backspace"], [19, "P (previous)"], [17, "N (next)"],
]);
const actionLabels: Record<Action["type"], string> = {
  lora: "LoRa", cloud: "Cloud", ble_keyboard: "Bluetooth keyboard", usb_companion: "USB to Companion",
  ble_midi: "Bluetooth MIDI", osc_udp: "OSC", udp: "UDP", tcp: "TCP", propresenter: "ProPresenter",
};
function actionLabel(type: Action["type"]) {
  return type === "ble_keyboard" && device?.status?.capabilities.native_usb ? "USB keyboard" : actionLabels[type];
}
const events = ["previous", "next"] as const;
type Event = typeof events[number];
function actionDetail(a: Action) {
  if (a.type === "ble_keyboard") return commonKeys.get(a.key) ?? `HID ${a.key}`;
  if (a.type === "ble_midi") return `Channel ${a.midi.channel} · ${a.midi.type} ${a.midi.number}`;
  if (a.type === "propresenter") return `${a.host}:${a.port}`;
  if (["osc_udp", "udp", "tcp"].includes(a.type)) return `${a.host}:${a.port} · ${a.type === "osc_udp" ? a.osc : a.payload}`;
  return "";
}
function notify(s: string, error = false) {
  message = s;
  isError = error;
}
function lost() {
  device?.lost();
  device = undefined;
  draft = undefined;
  wifiEdits = [];
  radioEdit = { op: "keep", value: "" };
  notify(
    "Disconnected. Reconnect by USB serial and reread settings before editing again. An unfinished edit expires after two minutes without activity.",
    true,
  );
  render();
}
async function run(fn: () => Promise<void>) {
  if (busy) return;
  busy = true;
  stateChanged();
  for (const b of root.querySelectorAll<HTMLButtonElement>("button"))
    if (b.id !== "disconnect") b.disabled = true;
  for (const field of root.querySelectorAll<
    HTMLInputElement | HTMLSelectElement
  >("input,select"))
    field.disabled = true;
  try {
    await fn();
  } catch (e) {
    const errors: Record<string, string> = {
      RECOVERY_REQUIRED:
        "Stored settings need physical recovery. Use the clicker factory-reset menu; no settings were erased automatically.",
      TRANSACTION_CONFLICT:
        "This Apply identifier was reused with different content. Resolve the previous result before a new edit.",
      SETUP_REQUIRED:
        "Reconnect by USB serial and reread settings.",
      UNAUTHORIZED: "Reconnect by USB serial and reread settings.",
      UNSUPPORTED: "This operation needs the new direct-setup firmware. Update the connected device.",
      SESSION_EXPIRED: "Setup expired. Reread settings over USB serial and start the edit again.",
      STALE_REVISION:
        "Settings changed. Cancel and reread before editing again.",
      INVALID:
        "Some settings are invalid. Check names, endpoints, mappings, and secret actions.",
      TOO_LARGE: "Settings are too large for this device. Remove an action or Wi-Fi network, or shorten message text, then try again.",
      PERSIST_FAILED:
        "The device could not save settings. Reconnect and reread before retrying.",
      BUSY: "The device is busy. Finish or cancel an open edit, or wait for its two-minute idle timeout. Close any on-device menu before trying updates.",
      RATE_LIMITED: "Too many requests. Wait before trying again.",

    };
    const reason = e instanceof Error ? e.message : String(e);
    if (["UNAUTHORIZED", "SETUP_REQUIRED", "SESSION_EXPIRED"].includes(reason)) {
      device?.lost();
      draft = undefined;
      wifiEdits = [];
      radioEdit = { op: "keep", value: "" };
    }
    notify(errors[reason] ?? reason, true);
  } finally {
    if (!device) draft = undefined;
    busy = false;
    stateChanged();
    render();
  }
}
function actionForm(event: Event, a: Action, index: number, count: number, adding: boolean) {
  const name = `${event}-${index}`, output = a.type;
  let fields = "";
  if (output === "ble_keyboard") {
    const custom = !commonKeys.has(a.key);
    fields = `<label>Key<select id="${name}-keyChoice">${Array.from(commonKeys, ([key, label]) => `<option value="${key}" ${key === a.key ? "selected" : ""}>${label}</option>`).join("")}<option value="custom" ${custom ? "selected" : ""}>Custom HID usage</option></select></label>` +
      `${input("HID usage", `${name}-key`, a.key, "number", 'min="0" max="101" required')}${input("Modifier bits", `${name}-modifiers`, a.modifiers, "number", 'min="0" max="255" required')}`;
  } else if (output === "ble_midi") {
    fields = select("MIDI message", `${name}-midiType`, a.midi.type, ["note", "cc", "program"]) +
      input("MIDI channel", `${name}-channel`, a.midi.channel, "number", 'min="1" max="16" required') +
      input("Note / controller / program number", `${name}-number`, a.midi.number, "number", 'min="0" max="127" required') +
      input("MIDI value", `${name}-value`, a.midi.value, "number", 'min="0" max="127" required');
  } else if (output === "osc_udp") {
    fields = input("OSC address", `${name}-osc`, a.osc, "text", 'maxlength="64"') +
      input("OSC integer value", `${name}-value`, a.midi.value, "number", 'min="0" max="127"');
  } else if (output === "udp" || output === "tcp") {
    fields = input("Message text", `${name}-payload`, a.payload, "text", 'maxlength="128"');
  }
  if (["osc_udp", "udp", "tcp", "propresenter"].includes(output)) {
    fields = input("Destination host / IPv4", `${name}-host`, a.host, "text", 'required maxlength="63"') +
      input("Destination port", `${name}-port`, a.port, "number", 'min="1" max="65535" required') + fields;
  }
  const canSwitch = (output === "usb_companion" || output === "ble_keyboard") &&
    (preview || device?.status?.capabilities.outputs.includes("usb_companion"));
  const destination = canSwitch ? `<label>Send using<select id="${name}-route">
    <option value="ble_keyboard" ${output === "ble_keyboard" ? "selected" : ""}>${actionLabel("ble_keyboard")}</option>
    <option value="usb_companion" ${output === "usb_companion" ? "selected" : ""}>USB to Companion</option>
  </select></label>` : "";
  const hint = output === "lora" ? "Broadcast to receivers. Delivery cannot be confirmed." :
    output === "cloud" ? "Requires a channel connection and Wi-Fi." :
    output === "propresenter" ? "Controls the active playlist or library directly over Wi-Fi. Enable Network in ProPresenter Settings and enter its computer’s IP address and API port." :
    output === "tcp" ? "Sends the message followed by a newline over a new TCP connection." :
    output === "udp" ? "Sends the message as one UDP packet." :
    output === "osc_udp" ? "Sends one OSC message to this destination. Use /clikka/next or /clikka/previous with value 1 to include the originating remote name and ID for Bitfocus Companion." :
    output === "ble_midi" ? "Pair from the device’s Bluetooth menu. Notes release automatically." :
    output === "usb_companion" ? "Send this button over USB serial. This disables direct keyboard output for the button. Select this USB receiver on the Companion channel." :
    device?.status?.capabilities.native_usb ? "Send the key directly over USB. This disables USB to Companion for the button." :
    "Pair your computer from the device’s Bluetooth menu.";
  return `<form><h2 id="action-title">${adding ? "Add" : "Edit"} ${actionLabel(output)}</h2>
    <p class="hint">${event === "previous" ? "Previous" : "Next"} button · Action ${index + 1}</p>
    <label class="action-toggle"><input id="${name}-enabled" type="checkbox" ${a.enabled ? "checked" : ""}>Enabled</label>
    ${destination}<p class="hint">${hint}</p><div class="fields">${fields}</div>
    <div class="action-footer"><button type="submit" value="save">${adding ? "Add action" : "Save action"}</button><button type="button" id="close-action" class="secondary">Cancel</button></div>
    ${adding ? "" : `<div class="action-tools"><button type="submit" value="duplicate" class="text-button" ${count >= MAX_ACTIONS || output === "usb_companion" ? "disabled" : ""}>Duplicate</button><button type="submit" value="remove" formnovalidate class="text-button">Remove</button></div>`}</form>`;
}
function eventForm(event: Event, actions: Action[], role: Config["role"]) {
  const title = event === "previous" ? "Previous" : "Next";
  return `<fieldset class="event-config"><legend>${title} button</legend>
    <p class="hint">${role === "tx" ? "LoRa goes first, then keyboard and MIDI, then Wi-Fi and Cloud." : "Received clicks try keyboard and MIDI before Wi-Fi."} A busy output won’t hold up the others.</p>
    ${actions.length ? `<table class="action-list" aria-label="${title} button actions"><thead><tr><th scope="col">#</th><th scope="col">Action</th><th scope="col">Status</th></tr></thead><tbody>
      ${actions.map((a, i) => `<tr data-event="${event}" data-index="${i}"><td>${i + 1}</td><td><button id="${event}-row-${i}" type="button" class="action-link" aria-label="Edit ${title} action ${i + 1}: ${actionLabel(a.type)}">${actionLabel(a.type)}</button><small>${escape(actionDetail(a))}</small></td><td>${a.enabled ? "On" : "Off"}</td></tr>`).join("")}
    </tbody></table>` : '<p>No actions yet.</p>'}
    ${actions.length < MAX_ACTIONS ? `<div class="action-picker"><select id="${event}-type" aria-label="${title} button action type">${Object.entries(actionLabels).filter(([type]) => (role === "tx" || (type !== "lora" && type !== "cloud")) && (!["propresenter", "usb_companion"].includes(type) || preview || device?.status?.capabilities.outputs.includes(type))).map(([type]) => `<option value="${type}">${actionLabel(type as Action["type"])}</option>`).join("")}</select><button type="button" id="${event}-add" class="secondary">Add action</button></div>` : `<p class="hint">Maximum ${MAX_ACTIONS} actions per event.</p>`}
  </fieldset>`;
}
function buttonEditors(c: Config) {
  return events.map(event => eventForm(event, c.profiles[c.activeProfile][event], c.role)).join("");
}

function radioStatus() {
  const status = device?.status;
  if (!status?.capabilities.radio_hmac)
    return "Update firmware to pair LoRa devices securely.";
  const count = status.radioTransmitterCount;
  if (count && status.capabilities.maxRadioTransmitters)
    return `${Number(count)} of ${Number(status.capabilities.maxRadioTransmitters)} LoRa transmitters saved.`;
  if (status.radioKeyConfigured) return "LoRa group key saved.";
  return status.capabilities.radio_pairing
    ? "LoRa is off. Open LoRa pairing on both devices to connect them."
    : "LoRa is off. Set a group key in Radio settings.";
}
function radioPairing() {
  if (!device?.status?.capabilities.radio_hmac) return `<p>${radioStatus()}</p>`;
  const paired = device.status.radioKeyConfigured;
  const hasTransmitters = Boolean(device.status.radioTransmitterCount);
  const capabilities = device.status.capabilities;
  const pairingHint = capabilities.radio_listen_all
    ? "Repeat for each transmitter. All paired transmitters on the same preset can send clicks."
    : capabilities.maxRadioTransmitters
      ? "The receiver selects the newest pairing and keeps the others."
      : "The transmitter keeps its group key when you add receivers.";
  return `<h3>LoRa pairing</h3>
    <p>${radioStatus()}</p>
    ${device.status.capabilities.radio_pairing ? `<p class="hint">Finish editing, then open LoRa pairing on both devices. Press both buttons on the M5 or hold BOOT for 3 seconds on the T-Beam. Confirm only if the six digits match. ${pairingHint}</p>` : ""}
    <p class="hint">For USB setup, generate one key for the group. Copy it before applying changes, then paste it on each other device.</p>
    <label>Group key<select id="radioKeyOp">
      <option value="keep">${hasTransmitters ? "Keep all pairings" : paired ? "Keep saved key" : "Leave LoRa off"}</option>
      <option value="replace" ${radioEdit.op === "replace" ? "selected" : ""}>${paired ? "Replace group key" : "Set group key"}</option>
      ${paired ? `<option value="clear" ${radioEdit.op === "clear" ? "selected" : ""}>Clear key and disable LoRa</option>` : ""}
    </select></label>
    ${hasTransmitters && radioEdit.op !== "keep" ? '<p class="notice">Applying this change will erase all directly paired transmitters on this receiver.</p>' : ""}
    ${radioEdit.op === "clear" ? '<p class="notice">Applying changes will disable LoRa on this device.</p>' : ""}
    ${radioEdit.op === "replace" ? `
      ${input("New group key", "radioKey", "", "password", 'required autocomplete="off" spellcheck="false" autocapitalize="off"')}
      <button type="button" class="secondary" id="generateRadioKey">Generate key</button>
      <button type="button" class="secondary" id="copyRadioKey">Copy key</button>
      <button type="button" class="text-button" id="showRadioKey">Show key</button>
      <p class="hint" role="status" id="keyNotice">Keep a private copy for future receivers. Saved keys cannot be read back.</p>` : ""}`;
}
function render() {
  const s = device?.status, c = draft || device?.config;
  const saved = device?.config;
  const cloud = s?.cloud;
  const cloudEnabled = c?.role === "tx" && events.some(event => c.profiles[c.activeProfile][event].some(action => action.type === "cloud" && action.enabled));
  if (usb && saved) identify(saved.profiles[saved.activeProfile].name);
  root.innerHTML = `<div>
  ${preview ? '<p class="notice">Preview — sample device. Changes here are not saved to hardware.</p>' : ""}
  <p id="message" class="notice ${isError ? "error" : ""}" role="status" aria-live="polite">${escape(message)}</p>
  ${!s ? device ? '<section><h2>Reading your device</h2><p>Reading status and settings over USB serial…</p><button id="disconnect">Disconnect</button></section>' : `<section><p>Read the settings on this device, or open Flash to install firmware.</p><button id="serial">Read settings</button></section>` : `
  <section class="identity"><div><h2>${escape(c?.profiles[c.activeProfile].name || "Clikka")}</h2><p>${c?.role === "rx" ? "Receiver" : "Transmitter"}</p><p>ID: ${escape(s.deviceId)}</p><p>Firmware: ${escape(s.firmwareVersion)} · Revision ${c?.revision ?? s.revision}</p></div><span class="state">${draft ? "Editing · cues paused" : "Connected"}</span></section>
  ${s.recoveryRequired ? '<p class="notice error">Stored settings need physical recovery.</p>' : !c ? '<p>Reread settings to continue.</p>' : draft ? editor(draft) : `
  <section><h2>Button actions</h2><p>${radioStatus()}</p><p>${c.role === "tx" ? "LoRa broadcasts cannot confirm delivery." : s.capabilities.radio_listen_all ? "All paired transmitters on this preset can trigger actions. The receiver buttons browse signal strength." : "Switch transmitters with B1/B2 on the M5 or tap BOOT on the T-Beam."}</p>${buttonEditors(c)}<button id="edit" class="secondary">Edit settings</button></section>
  ${cloudEnabled && cloud?.wifiConnected !== undefined ? `<section><h2>Cloud connection</h2><p>Wi-Fi ${cloud.wifiConnected ? "connected" : "disconnected"} · Cloud ${cloud.connected ? "connected" : "connecting"}</p>${cloud.pairingCode && /^[A-Z0-9]{8}$/.test(cloud.pairingCode) ? `<p>Pairing code <strong>${escape(cloud.pairingCode)}</strong></p><p>Enter this code in Cloud → Cue Remote → Pair.</p>` : '<p class="hint">Refresh settings to check for a pairing code.</p>'}</section>` : ""}`}
  <div class="footer-actions"><button id="refresh" class="secondary" ${draft ? "disabled" : ""}>Refresh settings</button><button id="disconnect" class="text-button">Disconnect</button></div>`}
  <dialog id="action-dialog" class="account-dialog action-dialog" aria-labelledby="action-title"></dialog></div>`;
  bind();
  if (busy) for (const el of root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>("button,input,select")) if (el.id !== "disconnect") el.disabled = true;
  if (preview) for (const button of root.querySelectorAll<HTMLButtonElement>('#refresh, #disconnect, #editor button[type="submit"]')) button.disabled = true;
}
function editor(c: Config) {
  const p = c.profiles[c.activeProfile];
  const caps = device?.status?.capabilities;
  const presetHint = caps?.radio_listen_all
    ? "Use one preset for the receiver and all its transmitters. Changing the preset keeps every pairing."
    : caps?.maxRadioTransmitters
      ? "This preset applies to USB groups. Direct pairing saves each transmitter’s preset. Pair again if it changes."
      : "Use the same preset on TX and RX.";
  return `<form id="editor">
    <section><h2>Button actions</h2><div id="profiles"><h3>Profiles</h3><div class="profile-tabs">${c.profiles.map((p, i) => `<button type="button" data-profile="${i}" aria-pressed="${i === c.activeProfile}" class="${i === c.activeProfile ? "selected" : "secondary"}">${escape(p.name)}</button>`).join("")}<button type="button" id="addProfile" class="text-button" ${c.profiles.length >= 4 ? "disabled" : ""}>Add profile</button>${c.profiles.length > 1 ? '<button type="button" id="removeProfile" class="text-button">Remove active profile</button>' : ""}</div></div>
    <div class="fields">${input("Device name", "deviceName", p.name, "text", 'required maxlength="24"')}</div>
    <p class="hint">Shown on the device${c.role === "tx" ? " and receiver lists" : ""}. Maximum 24 UTF-8 bytes.</p>

    ${buttonEditors(c)}</section>
    <section><h2>Radio settings</h2><div class="fields">${select("Radio preset", "radio", c.radio, ["balanced", "long_range"])}</div><p class="hint">${presetHint}</p>${radioPairing()}</section>
    <section><h2>Wi-Fi networks${c.wifi.length ? ` · ${c.wifi.length} saved` : ""}</h2><p>For network outputs and updates. Networks are tried in order.</p>
    ${c.wifi.map((w, i) => {
      const edit = wifiEdits[i] ?? { op: "keep", value: "" };
      return `<fieldset><legend>Network ${i + 1}</legend><div class="fields">${input("Network name", `ssid-${i}`, w.ssid, "text", 'required maxlength="32"')}${select("Password action", `wifiOp-${i}`, edit.op, ["keep", "replace", "clear"])}${edit.op === "replace" ? input("New password", `wifiPassword-${i}`, edit.value, "password", 'required minlength="8" maxlength="63" autocomplete="new-password"') : ""}</div><button type="button" data-remove-wifi="${i}" class="text-button">Remove network ${i + 1}</button></fieldset>`;
    }).join("")}
    ${c.wifi.length ? "" : '<p class="hint">No networks saved.</p>'}<button type="button" id="addWifi" class="text-button">Add Wi-Fi network</button><p class="hint">Keep preserves the saved password. If you rename a network, choose Replace or Clear. Clear connects without a password.</p></section>
    <section class="apply-bar"><p>Apply or cancel to resume cues. Unsaved edits expire after two minutes without activity.</p><button type="submit">Apply changes</button><button id="cancel" type="button" class="secondary">Cancel</button></section></form>`;
}
function value(id: string) {
  return (element(id) as HTMLInputElement).value;
}
function capture() {
  if (!draft) return;
  if (element("radioKeyOp")) {
    const op = value("radioKeyOp");
    radioEdit = { op, value: op === "replace" && element("radioKey") ? value("radioKey") : "" };
  }
  draft.radio = value("radio") as Config["radio"];
  draft.wifi.forEach((network, i) => {
    network.ssid = value(`ssid-${i}`);
    wifiEdits[i] = { op: value(`wifiOp-${i}`), value: element(`wifiPassword-${i}`) ? value(`wifiPassword-${i}`) : wifiEdits[i]?.value ?? "" };
  });
  draft.profiles[draft.activeProfile].name = value("deviceName");
}
function captureAction(name: string, a: Action) {
  a.enabled = (element(`${name}-enabled`) as HTMLInputElement).checked;
  if (element(`${name}-host`)) a.host = value(`${name}-host`);
  if (element(`${name}-port`)) a.port = Number(value(`${name}-port`));
  if (element(`${name}-key`)) a.key = Number(value(`${name}-key`));
  if (element(`${name}-modifiers`)) a.modifiers = Number(value(`${name}-modifiers`));
  if (element(`${name}-value`)) a.midi.value = Number(value(`${name}-value`));
  if (element(`${name}-midiType`)) a.midi.type = value(`${name}-midiType`) as typeof a.midi.type;
  if (element(`${name}-channel`)) a.midi.channel = Number(value(`${name}-channel`));
  if (element(`${name}-number`)) a.midi.number = Number(value(`${name}-number`));
  if (element(`${name}-osc`)) a.osc = value(`${name}-osc`);
  if (element(`${name}-payload`)) a.payload = value(`${name}-payload`);
}
function on(id: string, fn: () => Promise<void>) {
  element(id)?.addEventListener("click", () => void run(fn));
}
async function connected(transport: SerialTransport) {
  const session = new DeviceSession(transport);
  device = session;
  notify("Reading settings…");
  render();
  try {
    await session.refresh();
    if (!session.status?.recoveryRequired) await session.read();
    notify(session.status?.recoveryRequired ? "Connected by USB serial. Stored settings need physical recovery." : "Settings loaded.");
  } catch (e) { await transport.disconnect(); throw e; }

}
async function connect() {
  if (usb) await connected(await SerialTransport.connect(await usb.open(), lost));
}
async function beginEdit() {
  draft = preview ? structuredClone(selected().config!) : await selected().begin();
  wifiEdits = [];
  radioEdit = { op: "keep", value: "" };
  notify(preview ? "Editing sample settings." : "Editing this device. Cues are paused.");
}
function openAction(event: Event, index: number, type?: Action["type"], changed?: Action) {
  const c = draft ?? selected().config!;
  const actions = c.profiles[c.activeProfile][event];
  const adding = type !== undefined, name = `${event}-${index}`;
  const a = changed ?? (adding ? newAction(type, event) : structuredClone(actions[index]));
  const dialog = element("action-dialog") as HTMLDialogElement;
  dialog.innerHTML = actionForm(event, a, index, actions.length, adding);
  const route = element(`${name}-route`) as HTMLSelectElement | null;
  if (route) route.onchange = () => {
    captureAction(name, a);
    a.type = route.value as Action["type"];
    openAction(event, index, type, a);
    element(`${name}-route`)?.focus();
  };
  const choice = element(`${name}-keyChoice`) as HTMLSelectElement | null;
  const usage = element(`${name}-key`) as HTMLInputElement | null;
  if (choice && usage) {
    choice.onchange = () => { if (choice.value === "custom") usage.focus(); else usage.value = choice.value; };
    usage.oninput = () => { choice.value = commonKeys.has(Number(usage.value)) && usage.value ? usage.value : "custom"; };
  }
  element("close-action")!.onclick = () => dialog.close();
  const focusRow = () => (element(`${event}-row-${index}`) ?? element(`${event}-add`))?.focus();
  dialog.onclose = focusRow;
  dialog.querySelector("form")!.onsubmit = e => {
    e.preventDefault();
    const op = (e.submitter as HTMLButtonElement | null)?.value;
    capture();
    captureAction(name, a);
    void run(async () => {
      if (!draft) {
        await beginEdit();
        if (draft!.revision !== c.revision) {
          try { if (!preview) await selected().cancel(); } finally { draft = undefined; }
          throw Error("Settings changed on the device. Review the refreshed action list and try again.");
        }
      }
      const list = draft!.profiles[draft!.activeProfile][event];
      if (op === "remove") list.splice(index, 1);
      else {
        if (a.enabled) {
          for (const other of list) {
            if ((a.type === "usb_companion" && ["ble_keyboard", "usb_companion"].includes(other.type)) ||
                (a.type === "ble_keyboard" && other.type === "usb_companion")) other.enabled = false;
          }
        }
        list[index] = a;
        if (op === "duplicate" && list.length < MAX_ACTIONS) list.splice(index + 1, 0, structuredClone(a));
      }
      notify("Action staged. Apply changes to save it on the device.");
    }).then(focusRow);
  };
  if (!dialog.open) dialog.showModal();
}
function bind() {
  element("radioKeyOp")?.addEventListener("change", () => { capture(); render(); });
  const key = element("radioKey") as HTMLInputElement | null;
  if (key) {
    key.value = radioEdit.value;
    const notice = element("keyNotice")!;
    key.oninput = () => { notice.textContent = "Copy the key before applying changes."; };
    element("generateRadioKey")!.onclick = () => {
      key.value = randomHex(32);
      notice.textContent = "New key generated. Copy it before applying changes.";
    };
    element("showRadioKey")!.onclick = () => {
      key.type = key.type === "password" ? "text" : "password";
      element("showRadioKey")!.textContent = key.type === "password" ? "Show key" : "Hide key";
    };
    element("copyRadioKey")!.onclick = async () => {
      try {
        const edit = radioKeyEdit("replace", key.value);
        if (edit.op === "replace") await navigator.clipboard.writeText(edit.value);
        notice.textContent = "Copied. Clear your clipboard after pairing all devices.";
      } catch {
        key.focus();
        key.select();
        notice.textContent = "Check the key and copy it manually.";
      }
    };
  }
  root.querySelectorAll<HTMLTableRowElement>(".action-list tbody tr").forEach(row => {
    row.onclick = () => { if (!busy) openAction(row.dataset.event as Event, Number(row.dataset.index)); };
  });
  const c = draft ?? device?.config;
  if (c) for (const event of events) {
    const add = element(`${event}-add`);
    if (add) add.onclick = () => openAction(event, c.profiles[c.activeProfile][event].length, value(`${event}-type`) as Action["type"]);
  }
  for (const id of draft?.wifi.map((_, i) => `wifiOp-${i}`) ?? []) {
    element(id)?.addEventListener("change", () => { capture(); render(); });
  }
  on("serial", connect);
  on("edit", beginEdit);
  on("refresh", async () => {
    if (draft) throw Error("Apply or cancel before rereading");
    await selected().refresh();
    await selected().read();
    notify("Committed settings reread.");
  });
  element("disconnect")?.addEventListener("click", () => {
    const session = device;
    if (!session) return;
    if (!busy && session.session) {
      void run(async () => {
        try { await session.cancel(); }
        finally { await session.transport.disconnect(); }
      });
    } else void session.transport.disconnect().catch(lost);
  });
  on("cancel", async () => {
    try {
      if (!preview) await selected().cancel();
    } finally {
      draft = undefined;
      wifiEdits = [];
      radioEdit = { op: "keep", value: "" };
    }
    notify("Changes discarded. Button output resumed.");
  });
  root.querySelector("#editor")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!draft || busy) return;
    capture();
    const secrets: Secrets = {
      wifi: draft.wifi.map((network, i) => {
        const edit = wifiEdits[i];
        network.configured = edit.op === "keep"
          ? selected().config!.wifi.find((saved) => saved.ssid === network.ssid)?.configured ?? false
          : edit.op === "replace";
        return edit.op === "replace" ? { ssid: network.ssid, op: "replace", value: edit.value }
          : { ssid: network.ssid, op: edit.op as "keep" | "clear" };
      }),
      pairs: keepPairs(selected().config!),
    };
    const targetSession = selected(),
      configToApply = draft!;
    void run(async () => {
      try {
        if (radioEdit.op !== "keep") secrets.radioKey = radioKeyEdit(radioEdit.op, radioEdit.value);
        await targetSession.apply(configToApply, secrets);
      } finally {
        if (!targetSession.session) {
          draft = undefined;
          wifiEdits = [];
          radioEdit = { op: "keep", value: "" };
        }
      }
      draft = undefined;
      notify("Changes saved on this device. Button output resumed.");
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-profile]").forEach((b) =>
    b.addEventListener("click", () => {
      capture();
      draft!.activeProfile = Number(b.dataset.profile);
      render();
    }),
  );
  on("addWifi", async () => {
    capture();
    draft!.wifi.push({ ssid: "", configured: false });
    wifiEdits.push({ op: "replace", value: "" });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-remove-wifi]").forEach((button) => {
    button.addEventListener("click", () => {
      capture();
      const i = Number(button.dataset.removeWifi);
      draft!.wifi.splice(i, 1);
      wifiEdits.splice(i, 1);
      render();
    });
  });
  on("addProfile", async () => {
    capture();
    const p = structuredClone(draft!.profiles[draft!.activeProfile]);
    p.name = `Profile ${draft!.profiles.length + 1}`;
    draft!.profiles.push(p);
    draft!.activeProfile = draft!.profiles.length - 1;
  });
  on("removeProfile", async () => {
    capture();
    draft!.profiles.splice(draft!.activeProfile, 1);
    draft!.activeProfile = 0;
  });
}
if (preview) {
  device = new DeviceSession({ request: async () => { throw Error("Preview only"); }, disconnect: async () => {} });
  device.config = structuredClone(fixture) as Config;
  device.status = { deviceId: "aabbccddeeff", boardId: "thinknode_m5", firmwareVersion: "preview", schemaVersion: 4, protocolVersion: 2, revision: 0, setup: false, editing: false, claimed: true, capabilities: { ble_config: false, serial_config: true, lan_config: false, setup_hotspot: false, outputs: [] } };
  const view = new URLSearchParams(location.search).get("preview");
  if (view === "rx" || view === "tbeam") {
    device.status.capabilities.native_usb = view === "tbeam";
    device.config.role = "rx";
    for (const event of events) device.config.profiles[0][event] = [newAction("ble_keyboard", event)];
  }
  if (view === "osc" || view === "midi") {
    for (const event of events) device.config.profiles[0][event] = view === "osc" ?
      [newAction("lora", event), { ...newAction("osc_udp", event), host: "192.168.1.10" }, { ...newAction("osc_udp", event), host: "192.168.1.20", port: 9000 }] : [newAction("ble_midi", event)];
  }
  device.status.capabilities.fixed_role = device.config.role;
  device.status.capabilities.radio_hmac = true;
  device.status.capabilities.radio_pairing = true;
  if (["edit", "rx", "tbeam", "osc", "midi"].includes(view || "")) draft = structuredClone(device.config);
}
render();
return {
  connect: async () => { if (usb && !device) await run(connect); },
  get connected() { return !!device; },
  get role() { return device?.config?.role; },
  get locked() { return busy || !!draft && !preview; },
  async disconnect() { await device?.transport.disconnect(); },
};
}
