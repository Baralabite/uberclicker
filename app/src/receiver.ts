import { desktop as native, nativeInvoke as invoke } from "./native";
import { discoverDevices } from "./usb";
import { cueLogMarkup, mountCueLog } from "./cue-log";
import "./receiver.css";

export function mountChannelOutput(root: HTMLDivElement, room: string, inputControls?: HTMLElement) {
const lan = room.startsWith("lan-");
let disposed = false;
let timer: ReturnType<typeof setInterval> | undefined;
let applications: { id: string; name: string }[] = [];
let applicationTargets = false;
const element = (id: string) => root.querySelector<HTMLElement>(`[id="${id}"]`);

type Mapping = { keyboard: { enabled: boolean; key: string; modifiers: string[]; application: string }; osc: { enabled: boolean; host: string; port: number; address: string; value: number } };
type Bitfocus = { enabled: boolean; host: string; port: number };
type Settings = { usbPort: string; enabled: boolean; bitfocus: Bitfocus; outputOnStartup: boolean; previous: Mapping; next: Mapping };
type Status = { lanConnected?: string[]; usbConnected?: boolean; usbStatus?: string; connected: boolean; armed: boolean; waitingForApplication?: string | null; room: string; error: string; lastTransmitter: string; lastTransmitterName?: string };
type View = { logRevision?: number; settings: Settings; status: Status; api: string };
const makeMapping = (key: string, address: string): Mapping => ({ keyboard: { enabled: true, key, modifiers: [], application: "" }, osc: { enabled: false, host: "127.0.0.1", port: 8000, address, value: 1 } });
let state: View = { settings: { usbPort: "", enabled: false, bitfocus: { enabled: false, host: "127.0.0.1", port: 8000 }, outputOnStartup: true, previous: makeMapping("PageUp", "/previous"), next: makeMapping("PageDown", "/next") }, status: { connected: false, armed: false, room: "", error: "", lastTransmitter: "" }, api: "https://api.clikka.org" };
let busy = false, dirty = false, revision = 0;
let saving: Promise<boolean> | undefined;
const keys: [string, string][] = [["LeftArrow", "Left arrow"], ["RightArrow", "Right arrow"], ["PageUp", "Page up"], ["PageDown", "Page down"], ["UpArrow", "Up arrow"], ["DownArrow", "Down arrow"], ["Space", "Space"], ["Return", "Enter"], ["Escape", "Escape"], ["Home", "Home"], ["End", "End"], ["Tab", "Tab"], ["Backspace", "Backspace"], ["F5", "F5"], ["b", "B"], ["n", "N"], ["p", "P"], ["w", "W"]];
const escape = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const directions = ["previous", "next"] as const;
function directionLegend(button: typeof directions[number]) {
  return `<legend><span class="button-symbol" aria-hidden="true">${button === "previous" ? "◀" : "▶"}</span>${button === "previous" ? "Previous" : "Next"}</legend>`;
}
function keyboardMapping(button: typeof directions[number]) {
  const m = state.settings[button];
  return `<fieldset class="mapping">${directionLegend(button)}
    <label>Key<select name="${button}-key">${keys.map(([key, name]) => `<option value="${key}" ${m.keyboard.key === key ? "selected" : ""}>${name}</option>`).join("")}</select></label>
    <div class="modifiers" role="group" aria-label="${button} key modifiers">${["Control", "Alt", "Shift", "Meta"].map(mod => `<label><input type="checkbox" name="${button}-${mod}" ${m.keyboard.modifiers.includes(mod) ? "checked" : ""}>${mod === "Meta" ? "Cmd / Win" : mod === "Control" ? "Ctrl" : mod}</label>`).join("")}</div>
  </fieldset>`;
}
function oscMapping(button: typeof directions[number]) {
  const osc = state.settings[button].osc;
  return `<fieldset class="mapping">${directionLegend(button)}
    <label class="toggle"><input type="checkbox" id="${button}-osc" name="${button}-osc" ${osc.enabled ? "checked" : ""}>Enable ${button} cue</label>
    <fieldset class="mapping osc-mapping-fields" id="${button}-osc-fields">
    <div class="destination"><label>Host<input name="${button}-host" value="${escape(osc.host)}" required maxlength="64" spellcheck="false"></label><label>Port<input name="${button}-port" type="number" min="1" max="65535" value="${osc.port}" required></label></div>
    <div class="destination"><label>Address<input name="${button}-address" value="${escape(osc.address)}" pattern="/[A-Za-z0-9_&#92;/&#92;-]*" maxlength="64" required spellcheck="false"></label><label>Integer<input name="${button}-value" type="number" min="-2147483648" max="2147483647" value="${osc.value}" required></label></div>
    </fieldset></fieldset>`;
}
function sectionToggle(id: string, title: string, enabled: boolean) {
  return `<label class="mapping-toggle"><span>${title}</span><span class="mapping-status" id="${id}-status" aria-hidden="true"></span><input type="checkbox" id="${id}-enabled" aria-controls="${id}-fields" ${enabled ? "checked" : ""}></label>`;
}
const mixedApplication = "__mixed__";
function sharedKeyboard() {
  const previous = state.settings.previous.keyboard, next = state.settings.next.keyboard;
  const selected = previous.application === next.application ? previous.application : mixedApplication;
  return `<div class="keyboard-settings">
  <label>Send keystrokes to<select id="keyboard-application">${applicationOptions(selected)}</select></label>
  ${applicationTargets ? '<button type="button" class="text" id="refresh-applications">Refresh applications</button>' : ""}
  </div>`;
}
function applicationOptions(selected: string) {
  const options = [...applications];
  if (selected && selected !== mixedApplication && !options.some(app => app.id === selected)) options.push({ id: selected, name: `${selected} (not running)` });
  return `${selected === mixedApplication ? '<option value="__mixed__" selected disabled>Different saved applications</option>' : ""}<option value="">System — focused application</option>${options.map(app => `<option value="${escape(app.id)}" ${app.id === selected ? "selected" : ""}>${escape(app.name)}</option>`).join("")}`;
}
function updateApplications(result: unknown) {
  applications = (result as { applications: typeof applications }).applications;
  const select = element("keyboard-application") as HTMLSelectElement;
  const selected = select.value;
  select.innerHTML = applicationOptions(selected);
  select.value = selected;
}
let refreshLog: ReturnType<typeof mountCueLog> | undefined;
async function refreshPorts() {
  const select = element("usb-port") as HTMLSelectElement;
  try {
    const devices = await discoverDevices();
    if (disposed) return;
    const selected = select.value;
    const options = devices.map(d => new Option(`${d.label} · ${d.id}`, d.id));
    if (selected && !devices.some(d => d.id === selected)) options.unshift(new Option(`${selected} (disconnected)`, selected));
    select.replaceChildren(new Option("None", ""), ...options);
    select.value = selected;
  } catch (e) { if (!disposed) message(`Couldn’t list USB ports. ${String(e)}`); }
}
function render() {
  root.innerHTML = `  <section class="output-section" aria-labelledby="output-title"><div class="section-heading"><h3 id="output-title">Output on this computer</h3><div class="output-controls"><button type="button" class="arm" id="arm">Enable output</button></div></div><p class="small" id="output-hint">Output is paused. Check output settings, then enable.</p>
  <p class="small" id="connection-state" role="status"></p><p class="small" id="last-remote"></p>
  <p id="message" role="status" aria-live="polite"></p>
  <form id="mappings">
  ${room === "local" || lan ? "" : `<div class="usb-input">
    <label>USB receiver<select id="usb-port"><option value="">None</option>${state.settings.usbPort ? `<option selected value="${escape(state.settings.usbPort)}">${escape(state.settings.usbPort)}</option>` : ""}</select></label>
    <button type="button" class="secondary" id="scan-inputs">Refresh</button>
  </div>
  <p class="small">USB forwards clicks accepted by the receiver independently of Cloud routing. Matching cues run once.</p>`}
  <fieldset class="cue-configuration"><legend>Cue mappings</legend>
  <section class="mapping-section">
    ${sectionToggle("keyboard", "Keyboard", state.settings.previous.keyboard.enabled || state.settings.next.keyboard.enabled)}
    <fieldset class="mapping-body" id="keyboard-fields"><legend class="sr-only">Keyboard mappings</legend>
      ${sharedKeyboard()}<div class="mappings">${directions.map(keyboardMapping).join("")}</div>
    </fieldset>
  </section>
  <section class="mapping-section">
    ${sectionToggle("osc", "OSC", state.settings.previous.osc.enabled || state.settings.next.osc.enabled)}
    <fieldset class="mapping-body" id="osc-fields"><legend class="sr-only">OSC mappings</legend>
      <div class="mappings">${directions.map(oscMapping).join("")}</div>
      <p class="small">OSC sends one integer to localhost or an IP address. Use /clikka/next/key or /clikka/previous/key for the original press key, regardless of the integer value.</p>
    </fieldset>
  </section>
  <section class="mapping-section">
    ${sectionToggle("bitfocus", "Bitfocus Companion", state.settings.bitfocus.enabled)}
    <fieldset class="mapping-body" id="bitfocus-fields"><legend class="sr-only">Bitfocus Companion mappings</legend>
      <p class="small">Install the updated Clikka module in Bitfocus Companion, select Clikka remote / Companion (identified OSC), and match the UDP port below. Each forwarded cue includes its original press key.</p>
      <div class="destination"><label>Bitfocus host / IPv4<input id="bitfocus-host" value="${escape(state.settings.bitfocus.host)}" required maxlength="64" spellcheck="false"></label><label>UDP port<input id="bitfocus-port" type="number" min="1" max="65535" value="${state.settings.bitfocus.port}" required></label></div>
      <p class="small">Use the module’s Previous cue ID and Next cue ID variables to trigger actions.</p>
    </fieldset>
  </section>
  </fieldset></form>
  ${cueLogMarkup}
  </section>
  `;
  refreshLog = mountCueLog(root, room);
  if (inputControls) element("mappings")!.before(inputControls);
  if (room !== "local" && !lan) {
    element("scan-inputs")!.onclick = () => void refreshPorts();
    void refreshPorts();
  }
  (element("keyboard-enabled") as HTMLInputElement).indeterminate = state.settings.previous.keyboard.enabled !== state.settings.next.keyboard.enabled;
  (element("osc-enabled") as HTMLInputElement).indeterminate = state.settings.previous.osc.enabled !== state.settings.next.osc.enabled;
  element("arm")!.onclick = () => void toggleOutput();
  element("refresh-applications")?.addEventListener("click", () => void action("output_applications", {}, updateApplications));
  const form = element("mappings") as HTMLFormElement;
  form.oninput = event => {
    const osc = element("osc-enabled") as HTMLInputElement;
    const previous = element("previous-osc") as HTMLInputElement;
    const next = element("next-osc") as HTMLInputElement;
    if (event.target === osc) {
      previous.checked = next.checked = osc.checked;
    } else if (event.target === previous || event.target === next) {
      osc.checked = previous.checked || next.checked;
      osc.indeterminate = previous.checked !== next.checked;
    }
    markDirty();
  };
  form.addEventListener("focusout", e => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) void saveIfDirty();
  });
  form.onchange = () => { markDirty(); void saveIfDirty(); };
  form.onsubmit = e => { e.preventDefault(); void saveIfDirty(true); };
  update();
}
function markDirty() {
  dirty = true;
  revision++;
  update();
}
async function toggleOutput() {
  const enabled = !state.settings.enabled;
  if (enabled && !(await saveIfDirty(true))) return;
  await action("channel_enable", { enabled });
}
async function saveMappings(form: HTMLFormElement) {
  const data = new FormData(form), settings = structuredClone(state.settings);
  const checked = (id: string) => (element(id) as HTMLInputElement).checked;
  const value = (id: string) => (element(id) as HTMLInputElement).value;
  if (element("usb-port")) settings.usbPort = value("usb-port");
  const keyboard = element("keyboard-enabled") as HTMLInputElement;
  const application = (element("keyboard-application") as HTMLSelectElement).value;
  for (const button of directions) {
    const mapping = settings[button];
    mapping.keyboard.enabled = keyboard.indeterminate ? mapping.keyboard.enabled : keyboard.checked;
    if (keyboard.checked || keyboard.indeterminate) mapping.keyboard = {
      enabled: mapping.keyboard.enabled,
      key: String(data.get(`${button}-key`)),
      modifiers: ["Control", "Alt", "Shift", "Meta"].filter(mod => data.has(`${button}-${mod}`)),
      application: application === mixedApplication ? mapping.keyboard.application : application,
    };
    mapping.osc.enabled = checked(`${button}-osc`);
    if (mapping.osc.enabled) mapping.osc = {
      enabled: true,
      host: String(data.get(`${button}-host`)),
      port: Number(data.get(`${button}-port`)),
      address: String(data.get(`${button}-address`)),
      value: Number(data.get(`${button}-value`)),
    };
  }
  settings.bitfocus.enabled = checked("bitfocus-enabled");
  if (settings.bitfocus.enabled) settings.bitfocus = {
    enabled: true, host: value("bitfocus-host").trim(), port: Number(value("bitfocus-port")),
  };
  const savedRevision = revision;
  try {
    await invoke("channel_save", { room, settings });
    state.settings = settings;
    dirty = savedRevision !== revision;
    if (!disposed) message("");
    return true;
  } catch (error) {
    if (!disposed) message(`Couldn’t save mappings. ${String(error)}`);
    return false;
  }
}
async function saveIfDirty(report = false): Promise<boolean> {
  while (saving) await saving;
  if (disposed) return false;
  if (!dirty) return true;
  if (busy || state.settings.enabled) return false;
  const form = element("mappings") as HTMLFormElement;
  if (!(report ? form.reportValidity() : form.checkValidity())) {
    message("Complete the required mapping fields to save your changes.");
    return false;
  }
  const pending = saveMappings(form);
  saving = pending;
  let saved: boolean;
  try { saved = await pending; }
  finally {
    if (saving === pending) saving = undefined;
    if (!disposed) update();
  }
  return saved && (!report || !dirty || await saveIfDirty(true));
}
function message(text: string) { element("message")!.textContent = text; }
function update() {
  const s = state.status;
  const live = state.settings.enabled;
  const waiting = s.waitingForApplication;
  const target = applications.find(app => app.id === waiting)?.name ?? waiting;
  void refreshLog?.(state.logRevision ?? 0);
  const remoteCount = s.lanConnected?.length ?? 0;
  const links = [room === "local" ? "Standalone output" : lan ? s.connected ? `${remoteCount} LAN remote${remoteCount === 1 ? "" : "s"} connected` : "Waiting for LAN remotes…" : s.connected ? "Cloud connected" : "Connecting to Cloud…"];
  if (state.settings.usbPort) links.push(s.usbStatus || "Waiting for USB receiver");
  if (live && target) links.push(`Output paused until you reopen ${target}.`);
  element("connection-state")!.textContent = state.settings.enabled ? links.join(" · ") : "";
  const arm = element("arm") as HTMLButtonElement;
  arm.textContent = live ? "Disable output" : "Enable output";
  arm.classList.toggle("enabled", live);
  arm.setAttribute("aria-pressed", String(live));
  element("output-hint")!.textContent = saving ? "Saving changes…" : dirty ? "Changes save when you leave a field." : "";
  element("last-remote")!.textContent = s.lastTransmitter
    ? `Last remote · ${s.lastTransmitterName || "Unknown name"} (${s.lastTransmitter})`
    : "No identified cues yet";
  for (const control of root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>("button, input, select")) {
    if (inputControls?.contains(control)) continue;
    control.disabled = busy || (control.closest("#mappings") !== null && state.settings.enabled);
  }
  for (const id of ["keyboard", "osc", "bitfocus"]) {
    const toggle = element(`${id}-enabled`) as HTMLInputElement;
    const fields = element(`${id}-fields`) as HTMLFieldSetElement;
    const active = toggle.checked || toggle.indeterminate;
    fields.hidden = !active;
    fields.disabled = fields.hidden || busy || state.settings.enabled;
    element(`${id}-status`)!.textContent = !active ? "Disabled" : toggle.indeterminate ? "Partial" : "Enabled";
  }
  for (const button of directions) {
    const fields = element(`${button}-osc-fields`) as HTMLFieldSetElement;
    fields.hidden = !(element(`${button}-osc`) as HTMLInputElement).checked;
    fields.disabled = fields.hidden;
  }
}
async function action(command: string, args: Record<string, unknown> = {}, then?: (value: unknown) => void) {
  while (saving) await saving;
  if (busy || !native || disposed) return false;
  busy = true; update();
  const toggle = command === "channel_enable";
  message(toggle ? (args.enabled ? "Enabling output…" : "Stopping channel…") : "");
  try {
    const result = await invoke(command, { ...args, room });
    if (disposed) return false;
    then?.(result);
    state = await invoke<View>("channel_view", { room });
    if (toggle && !disposed) message(state.status.error);
    return !disposed;
  }
  catch (e) {
    if (!disposed) message(toggle && args.enabled
      ? `Couldn’t start output. ${!lan && String(e) === "Not found" ? "The cloud service doesn’t support channel listeners yet." : String(e)}`
      : String(e));
    return false;
  }
  finally { busy = false; if (!disposed) update(); }
}
async function refresh() {
  if (!native || busy || saving || disposed) return;
  try {
    const previousError = state.status.error;
    const previousSettings = state.settings;
    const next = await invoke<View>("channel_view", { room });
    if (disposed || saving || busy || state.settings !== previousSettings) return;
    const resumed = state.status.waitingForApplication && next.status.armed;
    state = next;
    if (!dirty && JSON.stringify(previousSettings) !== JSON.stringify(next.settings)) render();
    else update();
    if (state.status.error || previousError !== state.status.error) message(state.status.error);
    if (resumed) {
      const apps = await invoke("output_applications");
      if (!disposed && !busy) updateApplications(apps);
    }
  }
  catch (e) { if (!disposed) message(String(e)); }
}
async function start() {
  root.innerHTML = '<p role="status">Loading output settings…</p>';
  try {
    const [view, apps] = await Promise.all([
      invoke<View>("channel_view", { room }),
      invoke<{ supported: boolean; applications: typeof applications }>("output_applications"),
    ]);
    if (disposed) return;
    state = view; applications = apps.applications; applicationTargets = apps.supported;
    render();
    if (state.status.error) message(state.status.error);
    timer = setInterval(() => void refresh(), 500);
  } catch (error) {
    if (!disposed) root.innerHTML = `<p role="status">${escape(String(error))}</p>`;
  }
}
void start();
return {
  dispose() { disposed = true; clearInterval(timer); },
  async saveIfDirty() {
    if (disposed) return false;
    if (busy) throw new Error("Wait for the output settings to finish updating.");
    return saveIfDirty(true);
  },
};
}

export function openStartupSettings(dialog: HTMLDialogElement) {
  dialog.innerHTML = `<div class="section-heading"><h2 id="settings-title">Settings</h2><button type="button" class="text" id="close-settings">Close</button></div><button class="secondary" type="button" id="open-cue-settings">Cue mode and colours</button><button class="secondary" type="button" data-app-updates>Check for updates</button><div class="cloud-receiver"><h3>Startup</h3><label class="toggle"><input type="checkbox" id="output-on-startup" disabled>Enable saved channels on startup</label><p class="small">Resume channels that were enabled when you last used Clikka Companion. Turn off to start with all output disabled.</p><label class="toggle"><input type="checkbox" id="start-on-boot" disabled>Start on boot</label><p class="small">Open Clikka Companion when you sign in. Changes save immediately.</p><p id="startup-message" role="status" aria-live="polite">Loading settings…</p></div>`;
  dialog.showModal();
  dialog.querySelector<HTMLButtonElement>("#close-settings")!.onclick = () => dialog.close();
  dialog.querySelector<HTMLButtonElement>("#open-cue-settings")!.onclick = () => {
    dialog.close();
    window.dispatchEvent(new Event("clikka:cue-settings"));
  };
  const output = dialog.querySelector<HTMLInputElement>("#output-on-startup")!;
  const boot = dialog.querySelector<HTMLInputElement>("#start-on-boot")!;
  const message = dialog.querySelector<HTMLElement>("#startup-message")!;
  void (async () => {
    try {
      const [view, starts] = await Promise.all([invoke<{ settings: { outputOnStartup: boolean } }>("view"), invoke<boolean>("autostart_enabled")]);
      if (!output.isConnected) return;
      output.checked = view.settings.outputOnStartup; boot.checked = starts;
      output.disabled = boot.disabled = false; message.textContent = "";
      for (const [control, command] of [[output, "set_output_on_startup"], [boot, "set_start_on_boot"]] as const) control.onchange = () => {
        const enabled = control.checked;
        output.disabled = boot.disabled = true;
        void invoke(command, { enabled }).then(() => { message.textContent = "Settings saved."; }).catch(error => { control.checked = !enabled; message.textContent = String(error); }).finally(() => { output.disabled = boot.disabled = false; });
      };
    } catch (error) { message.textContent = String(error); }
  })();
}
