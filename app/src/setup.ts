import type { UsbDevice } from "./usb";
import { SerialTransport } from "./serial";
import {
  DeviceSession,
  checkedConfig,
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
import { bitfocusOscAddresses, isBitfocusOscAddress } from "../../contracts/keyed-osc";

export function mountSetup(root: HTMLDivElement, usb: UsbDevice | undefined, stateChanged: () => void, identify: (name: string) => void) {
const element = (id: string) => root.querySelector<HTMLElement>(`[id="${id}"]`);
let device: DeviceSession | undefined,
  draft: Config | undefined,
  busy = false,
  message = "",
  isError = false;
let probe: Promise<void> | undefined;
let cancellingProbe = false;
function selected() { return device!; }
let radioEdit = { op: "keep", value: "" };
type Network = { original?: string; ssid: string; password: string; open: boolean };
let networks: Network[] | undefined;
const emptyNetwork = () => ({ ssid: "", password: "", open: false });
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
  return `<label>${label}<select id="${id}">${options.map((o) => `<option ${o === value ? "selected" : ""} value="${o}">${o[0].toUpperCase() + o.slice(1).replaceAll("_", " ")}</option>`).join("")}</select></label>`;
}
const commonKeys = new Map([
  [80, "Left Arrow"], [79, "Right Arrow"], [75, "Page Up"], [78, "Page Down"],
  [82, "Up Arrow"], [81, "Down Arrow"], [44, "Space"], [40, "Enter"],
  [41, "Escape"], [42, "Backspace"], [19, "P (previous)"], [17, "N (next)"],
]);
const actionLabels: Record<Action["type"], string> = {
  lora: "LoRa", cloud: "Cloud", lan: "LAN channel", ble_keyboard: "Bluetooth keyboard", usb_companion: "USB to Desktop",
  ble_midi: "Bluetooth MIDI", osc_udp: "OSC", udp: "UDP", tcp: "TCP",
};
function actionLabel(type: Action["type"]) {
  return type === "ble_keyboard" && device?.status?.capabilities.native_usb ? "USB keyboard" : actionLabels[type];
}
function actionName(action: Action) {
  return action.type === "osc_udp" && action.midi.value === 1 && isBitfocusOscAddress(action.osc)
    ? "Bitfocus Companion" : actionLabel(action.type);
}
const events = ["previous", "next"] as const;
type Event = typeof events[number];
function actionDetail(a: Action) {
  if (a.type === "ble_keyboard") return commonKeys.get(a.key) ?? `HID ${a.key}`;
  if (a.type === "ble_midi") return `Channel ${a.midi.channel} · ${a.midi.type} ${a.midi.number}`;
  if (["osc_udp", "udp", "tcp"].includes(a.type)) return `${a.host}:${a.port} · ${a.type === "osc_udp" ? a.osc : a.payload}`;
  return "";
}
function notify(s: string, error = false) {
  message = s;
  isError = error;
}
function discard() {
  draft = undefined;
  networks = undefined;
  radioEdit = { op: "keep", value: "" };
}
function lost() {
  device?.lost();
  device = undefined;
  discard();
  stateChanged();
  notify("Disconnected. Reconnect to read settings.", true);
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
      discard();
    }
    if (!cancellingProbe) notify(errors[reason] ?? reason, true);
  } finally {
    if (!device?.config) discard();
    busy = false;
    stateChanged();
    render();
    if (isError && !root.hidden) element("message")?.scrollIntoView({ block: "center" });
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
  if (["osc_udp", "udp", "tcp"].includes(output)) {
    fields = input("Destination host / IPv4", `${name}-host`, a.host, "text", 'required maxlength="63"') +
      input("Destination port", `${name}-port`, a.port, "number", 'min="1" max="65535" required') + fields;
  }
  const canSwitch = (output === "usb_companion" || output === "ble_keyboard") &&
    (preview || device?.status?.capabilities.outputs.includes("usb_companion"));
  const destination = canSwitch ? `<label>Send using<select id="${name}-route">
    <option value="ble_keyboard" ${output === "ble_keyboard" ? "selected" : ""}>${actionLabel("ble_keyboard")}</option>
    <option value="usb_companion" ${output === "usb_companion" ? "selected" : ""}>USB to Desktop</option>
  </select></label>` : "";
  return `<form><h2 id="action-title">${event === "previous" ? "Previous" : "Next"} · ${actionName(a)}</h2>
    ${destination}<div class="fields">${fields}</div>
    <div class="action-footer"><button type="submit" value="save">${adding ? "Add action" : "Save action"}</button><button type="button" id="close-action" class="secondary">Cancel</button></div>
    ${adding ? "" : `<div class="action-tools"><button type="submit" value="duplicate" class="text-button" ${count >= MAX_ACTIONS || output === "usb_companion" ? "disabled" : ""}>Duplicate</button><button type="submit" value="remove" formnovalidate class="text-button">Remove</button></div>`}</form>`;
}
function eventForm(event: Event, actions: Action[], role: Config["role"]) {
  const title = event === "previous" ? "Previous" : "Next";
  const types = (Object.keys(actionLabels) as Action["type"][]).filter(type =>
    (role === "tx" || (type !== "lora" && type !== "cloud" && type !== "lan")) &&
    (!["usb_companion", "lan"].includes(type) || preview || device?.status?.capabilities.outputs.includes(type)));
  return `<fieldset class="event-config"><legend>${title} button</legend>
    ${actions.map((a, i) => `<div class="action-row" data-event="${event}" data-index="${i}">
      <input type="checkbox" id="${event}-${i}-enabled" aria-label="Enable ${title} ${actionName(a)} action ${i + 1}" ${a.enabled ? "checked" : ""}>
      ${a.type === "lora" || a.type === "cloud" || a.type === "lan"
        ? `<label for="${event}-${i}-enabled">${actionName(a)}</label><button type="button" class="text-button" data-remove aria-label="Remove ${actionName(a)} from ${title}">Remove</button>`
        : `<button id="${event}-row-${i}" type="button" class="action-link">${actionName(a)}<small>${escape(actionDetail(a))}</small></button>`}
    </div>`).join("")}
    ${actions.length < MAX_ACTIONS ? `<select class="action-picker" id="${event}-type" aria-label="Add action to ${title} button">
      <option value="" disabled selected>Add action…</option>
      ${types.map(type => `<option value="${type}">${actionLabel(type)}</option>${type === "osc_udp" ? '<option value="bitfocus">Bitfocus Companion</option>' : ""}`).join("")}
    </select>` : ""}
  </fieldset>`;
}
function radioPairing() {
  const status = device?.status;
  if (!status?.capabilities.radio_hmac) return "";
  const paired = status.radioKeyConfigured;
  const hasTransmitters = Boolean(status.radioTransmitterCount);
  return `
    <label>Group key<select id="radioKeyOp">
      <option value="keep">${hasTransmitters ? "Keep all pairings" : paired ? "Keep saved key" : "Leave LoRa off"}</option>
      <option value="replace" ${radioEdit.op === "replace" ? "selected" : ""}>${paired ? "Replace group key" : "Set group key"}</option>
      ${paired ? `<option value="clear" ${radioEdit.op === "clear" ? "selected" : ""}>Clear key and disable LoRa</option>` : ""}
    </select></label>
    ${hasTransmitters && radioEdit.op !== "keep" ? '<p class="notice">Applying this change will erase all directly paired transmitters on this receiver.</p>' : ""}
    ${radioEdit.op === "clear" ? '<p class="notice">Applying changes will disable LoRa on this device.</p>' : ""}
    ${radioEdit.op === "replace" ? `
      ${input("New group key", "radioKey", "", "password", 'required autocomplete="off" spellcheck="false" autocapitalize="off"')}
      <div><button type="button" class="secondary" id="generateRadioKey">Generate key</button>
      <button type="button" class="secondary" id="copyRadioKey">Copy key</button>
      <button type="button" class="text-button" id="showRadioKey">Show key</button></div>
      <p class="hint" role="status" id="keyNotice">Keep a private copy for future receivers. Saved keys cannot be read back.</p>` : ""}`;
}
function render() {
  const s = device?.status, c = draft || device?.config;
  const saved = device?.config;
  const lanEnabled = c?.role === "tx" && events.some(event => c.profiles[c.activeProfile][event].some(action => action.type === "lan" && action.enabled));
  const cloud = s?.cloud;
  const cloudEnabled = c?.role === "tx" && events.some(event => c.profiles[c.activeProfile][event].some(action => action.type === "cloud" && action.enabled));
  if (usb && saved) identify(saved.profiles[saved.activeProfile].name);
  root.innerHTML = `
  ${preview ? '<p class="hint">Sample device · Changes won’t be saved</p>' : ""}
  <p id="message" class="notice ${isError ? "error" : ""}" role="status">${escape(message)}</p>
  ${!s ? device ? "" : '<button id="serial">Read settings</button>' : `
    ${device?.removedLegacyActions ? '<p class="notice">Applying settings removes retired presentation control actions.</p>' : ""}
    ${s.recoveryRequired ? '<p class="notice error">Stored settings need physical recovery.</p>' : !c ? "" : editor(c)}
    ${lanEnabled ? "<p>LAN channel enabled. Connect the remote to Wi-Fi, then find and add it in Clikka Desktop or Bitfocus Companion.</p>" : ""}
    ${cloudEnabled && cloud?.wifiConnected !== undefined ? `<p>Wi-Fi ${cloud.wifiConnected ? "connected" : "disconnected"} · Cloud ${cloud.connected ? "connected" : "connecting"}${cloud.pairingCode && /^[A-Z0-9]{8}$/.test(cloud.pairingCode) ? ` · Pairing code <strong>${cloud.pairingCode}</strong>` : ""}</p>` : ""}
    ${preview ? "" : `<div class="footer-actions" ${draft ? "hidden" : ""}>
      ${!s.recoveryRequired && s.capabilities.ota_session && c ? '<button id="check-firmware" class="text-button">Check for firmware updates</button>' : ""}
      <button id="refresh" class="text-button">Refresh</button><button id="disconnect" class="text-button">Disconnect</button>
    </div>`}`}
  <dialog id="action-dialog" class="account-dialog action-dialog" aria-labelledby="action-title"></dialog>`;
  bind();
  if (busy) for (const el of root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>("button,input,select")) if (el.id !== "disconnect") el.disabled = true;
}
function editor(c: Config) {
  const p = c.profiles[c.activeProfile];
  const rows: Network[] = networks ?? c.wifi.map(w => ({ original: w.ssid, ssid: w.ssid, password: "", open: !w.configured }));
  if (!rows.length) rows.push(emptyNetwork());
  return `<form id="editor">
    <section class="profile-row">
      ${c.profiles.length > 1 ? `<label>Profile<select id="profile">${c.profiles.map((profile, i) => `<option value="${i}" ${i === c.activeProfile ? "selected" : ""}>${escape(profile.name)}</option>`).join("")}</select></label>` : ""}
      ${input(c.role === "tx" ? "Transmitter name" : "Receiver name", "deviceName", p.name, "text", 'required maxlength="24"')}
      ${c.profiles.length < 4 ? '<button type="button" id="addProfile" class="text-button">Add profile</button>' : ""}
      ${c.profiles.length > 1 ? '<button type="button" id="removeProfile" class="text-button">Remove profile</button>' : ""}
    </section>
    ${device?.status?.capabilities.backlight ? `<section>
      <label class="action-toggle"><input type="checkbox" id="backlight" ${c.backlight ? "checked" : ""}>Enable backlight</label>
    </section>` : ""}
    <section>
      <div class="wifi-heading"><h2>Wi-Fi</h2><button type="button" id="addWifi" class="text-button">Add network</button></div>
      ${rows.map((w, i) => `<div class="wifi-row" data-original="${escape(w.original)}">
        ${input("Network name", `ssid-${i}`, w.ssid, "text", 'maxlength="32" placeholder="SSID" autocomplete="off" spellcheck="false"')}
        ${input("Password", `wifiPassword-${i}`, "", "password", 'minlength="8" maxlength="63" autocomplete="new-password"')}
        <label class="action-toggle"><input type="checkbox" id="open-${i}" ${w.open ? "checked" : ""}>No password</label>
        ${rows.length > 1 || w.original ? `<button type="button" data-remove-wifi="${i}" class="text-button" aria-label="Remove network ${i + 1}">Remove</button>` : ""}
      </div>`).join("")}
    </section>
    <section class="button-editors">${events.map(event => eventForm(event, p[event], c.role)).join("")}</section>
    <section class="radio-row">
      ${select("LoRa preset", "radio", c.radio, ["balanced", "long_range"])}
      ${device?.status?.capabilities.radio_band ? `<label>LoRa band<select id="radioBand" aria-describedby="bandHint">
        <option value="915" ${c.radioBand !== 868 ? "selected" : ""}>915 MHz band (917 MHz channel)</option>
        <option value="868" ${c.radioBand === 868 ? "selected" : ""}>868 MHz band (869.525 MHz channel)</option>
      </select></label>
      <p id="bandHint" class="hint">Match the band on both devices before pairing. Use compatible antennas and check local frequency rules.</p>` : ""}
      ${radioPairing()}
    </section>
    <div class="apply-bar" ${draft ? "" : "hidden"}><button id="cancel" type="button" class="text-button">Cancel</button><button type="submit" ${preview ? "disabled" : ""}>Apply changes</button></div>
  </form>`;
}
function value(id: string) {
  return (element(id) as HTMLInputElement).value;
}
function markChanged() {
  notify("");
  element("message")!.textContent = "";
  if (draft) return;
  draft = structuredClone(selected().config!);
  root.querySelector<HTMLElement>(".apply-bar")!.hidden = false;
  const footer = root.querySelector<HTMLElement>(".footer-actions");
  if (footer) footer.hidden = true;
  stateChanged();
}
function capture() {
  markChanged();
  if (element("radioKeyOp")) {
    const op = value("radioKeyOp");
    radioEdit = { op, value: op === "replace" && element("radioKey") ? value("radioKey") : "" };
  }
  draft!.radio = value("radio") as Config["radio"];
  if (element("radioBand")) draft!.radioBand = value("radioBand") === "868" ? 868 : 915;
  const backlight = element("backlight") as HTMLInputElement | null;
  if (backlight) draft!.backlight = backlight.checked;
  networks = Array.from(root.querySelectorAll<HTMLElement>(".wifi-row"), (row, i) => ({
    original: row.dataset.original,
    ssid: value(`ssid-${i}`),
    password: value(`wifiPassword-${i}`),
    open: (element(`open-${i}`) as HTMLInputElement).checked,
  }));
  draft!.profiles[draft!.activeProfile].name = value("deviceName");
}
function captureAction(name: string, a: Action) {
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
  notify("");
  render();
  try {
    await session.refresh();
    if (!session.status?.recoveryRequired) await session.read();
  } catch (e) { await transport.disconnect(); throw e; }
}
function connect() {
  if (!usb || device || busy) return;
  cancellingProbe = false;
  probe = run(async () => {
    const transport = await SerialTransport.connect(await usb.open(), lost);
    // Flash may have been selected while the OS was still opening the port.
    if (cancellingProbe) return transport.disconnect();
    await connected(transport);
  }).finally(() => {
    probe = undefined;
    cancellingProbe = false;
    stateChanged();
  });
  stateChanged();
  return probe;
}
function setAction(event: Event, index: number, action: Action) {
  capture();
  const list = draft!.profiles[draft!.activeProfile][event];
  if (action.enabled) {
    for (const other of list) {
      if ((action.type === "usb_companion" && ["ble_keyboard", "usb_companion"].includes(other.type)) ||
          (action.type === "ble_keyboard" && other.type === "usb_companion")) other.enabled = false;
    }
  }
  list[index] = action;
  return list;
}
function openAction(event: Event, index: number, type?: Action["type"], changed?: Action) {
  const c = draft ?? selected().config!;
  const actions = c.profiles[c.activeProfile][event];
  const adding = type !== undefined, name = `${event}-${index}`;
  const a = changed ?? (adding ? newAction(type, event) : structuredClone(actions[index]));
  if (adding && (type === "lora" || type === "cloud" || type === "lan")) {
    setAction(event, index, a);
    render();
    element(`${event}-${index}-enabled`)?.focus();
    return;
  }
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
    const custom = usage.closest("label")!;
    custom.hidden = choice.value !== "custom";
    choice.onchange = () => {
      custom.hidden = choice.value !== "custom";
      if (custom.hidden) usage.value = choice.value;
      else usage.select();
    };
  }
  element("close-action")!.onclick = () => dialog.close();
  const focusRow = () => (element(`${event}-row-${index}`) ?? element(`${event}-${index}-enabled`) ?? element(`${event}-type`))?.focus();
  dialog.onclose = focusRow;
  dialog.querySelector("form")!.onsubmit = e => {
    e.preventDefault();
    const op = (e.submitter as HTMLButtonElement | null)?.value;
    if (op === "remove") {
      capture();
      draft!.profiles[draft!.activeProfile][event].splice(index, 1);
    } else {
      captureAction(name, a);
      const list = setAction(event, index, a);
      if (op === "duplicate" && list.length < MAX_ACTIONS) list.splice(index + 1, 0, structuredClone(a));
    }
    dialog.close();
    render();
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
  const c = draft ?? device?.config;
  if (c) root.querySelectorAll<HTMLElement>(".action-row").forEach(row => {
    const event = row.dataset.event as Event, index = Number(row.dataset.index);
    const button = row.querySelector("button")!;
    button.onclick = () => {
      if (!button.hasAttribute("data-remove")) return openAction(event, index);
      capture();
      draft!.profiles[draft!.activeProfile][event].splice(index, 1);
      render();
      element(`${event}-type`)?.focus();
    };
    const enabled = row.querySelector("input")!;
    enabled.onchange = () => {
      const action = c.profiles[c.activeProfile][event][index];
      setAction(event, index, { ...action, enabled: enabled.checked });
      render();
      element(enabled.id)?.focus();
    };
  });
  if (c) for (const event of events) {
    const picker = element(`${event}-type`) as HTMLSelectElement | null;
    if (picker) picker.onchange = () => {
      const type = picker.value;
      picker.value = "";
      const index = c.profiles[c.activeProfile][event].length;
      if (type === "bitfocus") {
        const action = newAction("osc_udp", event);
        action.osc = bitfocusOscAddresses[event];
        action.midi.value = 1;
        openAction(event, index, "osc_udp", action);
      } else {
        openAction(event, index, type as Action["type"]);
      }
    };
  }
  element("editor")?.addEventListener("input", e => {
    if (!(e.target as HTMLElement).closest(".action-picker")) markChanged();
  });
  root.querySelectorAll<HTMLElement>(".wifi-row").forEach((row, i) => {
    const ssid = element(`ssid-${i}`) as HTMLInputElement;
    const password = element(`wifiPassword-${i}`) as HTMLInputElement;
    const open = element(`open-${i}`) as HTMLInputElement;
    password.value = networks?.[i]?.password ?? "";
    function update() {
      const saved = row.dataset.original === ssid.value && device?.config?.wifi.some(w => w.ssid === ssid.value && w.configured);
      ssid.required = !!password.value || open.checked || !!row.dataset.original;
      password.disabled = open.checked;
      password.required = !!ssid.value && !saved && !open.checked;
      password.placeholder = open.checked ? "" : saved ? "Saved" : "8–63 characters";
    }
    ssid.oninput = password.oninput = update;
    open.onchange = () => {
      if (open.checked) password.value = "";
      update();
    };
    update();
  });
  element("serial")?.addEventListener("click", () => void connect());
  on("check-firmware", async () => {
    await selected().openUpdateSession();
    notify("Update screen opened. Check and confirm installation on the device.");
  });
  on("refresh", async () => {
    if (draft) throw Error("Apply or cancel before rereading");
    await selected().refresh();
    await selected().read();
    notify("");
  });
  element("disconnect")?.addEventListener("click", () => void device?.transport.disconnect().catch(lost));
  element("cancel")?.addEventListener("click", () => {
    discard();
    notify("");
    render();
    stateChanged();
  });
  element("editor")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!draft || busy || preview) return;
    capture();
    const session = selected();
    const config = structuredClone(draft);
    const secrets: Secrets = { wifi: [], pairs: keepPairs(config) };
    config.wifi = networks!.filter(w => w.ssid).map(({ ssid, open, password }) => {
      secrets.wifi.push(open ? { ssid, op: "clear" } : password ? { ssid, op: "replace", value: password } : { ssid, op: "keep" });
      return { ssid, configured: !open };
    });
    void run(async () => {
      if (radioEdit.op !== "keep") secrets.radioKey = radioKeyEdit(radioEdit.op, radioEdit.value);
      checkedConfig(config);
      // Only the serial transaction pauses cues. Never overwrite a newer revision.
      try {
        const current = await session.begin();
        if (current.revision !== config.revision) {
          discard();
          throw Error("Device settings changed. Review the latest settings and try again.");
        }
        await session.apply(config, secrets);
        discard();
        notify("Changes saved.");
      } finally {
        if (session.session) await session.cancel();
      }
    });
  });
  element("profile")?.addEventListener("change", () => {
    capture();
    draft!.activeProfile = Number(value("profile"));
    render();
  });
  element("addWifi")?.addEventListener("click", () => {
    capture();
    networks!.push(emptyNetwork());
    render();
    element(`ssid-${networks!.length - 1}`)?.focus();
  });
  root.querySelectorAll<HTMLButtonElement>("[data-remove-wifi]").forEach((button) => {
    button.addEventListener("click", () => {
      capture();
      networks!.splice(Number(button.dataset.removeWifi), 1);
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
  device.status = { deviceId: "aabbccddeeff", boardId: "thinknode_m5", firmwareVersion: "preview", schemaVersion: 4, protocolVersion: 2, revision: 0, setup: false, editing: false, claimed: true, capabilities: { ble_config: false, serial_config: true, radio_band: true, lan_config: false, setup_hotspot: false, outputs: [] } };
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
  device.status.capabilities.backlight = !device.status.capabilities.native_usb;
  device.status.capabilities.radio_hmac = true;
  device.status.capabilities.radio_pairing = true;
}
render();
return {
  connect,
  get probing() { return !!probe; },
  get connected() { return !!device; },
  get boardId() { return device?.status?.boardId; },
  get role() { return device?.config?.role; },
  get locked() { return (busy && (!probe || usb?.nativeUsb)) || !!draft && !preview; },
  async disconnect() {
    if (probe) cancellingProbe = true;
    await device?.transport.disconnect();
    await probe;
  },
};
}
