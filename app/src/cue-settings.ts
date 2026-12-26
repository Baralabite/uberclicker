import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { desktop, mobile, nativeCue } from "./native";
import { newEndpoint, validateEndpoint, type Endpoint } from "./osc";
import { bitfocusOscAddresses } from "../../contracts/keyed-osc";
import "./cue-settings.css";

const key = "clikka_cue_settings_v1";
const canSendOsc = mobile || desktop;
const defaults = { background: "#2c50c8", foreground: "#ffffff", opacity: 100 };
type Appearance = typeof defaults;
export type CueSettings = Appearance & { mode: "cloud" | "osc" | "lan"; endpoints: Endpoint[]; tilt?: boolean };

export function checkedCueSettings(saved: CueSettings): CueSettings {
  if (!saved || (saved.tilt !== undefined && typeof saved.tilt !== "boolean") || !["cloud", "osc", "lan"].includes(saved.mode) ||
      ![saved.background, saved.foreground].every(color => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) ||
      !Number.isInteger(saved.opacity) || saved.opacity < 0 || saved.opacity > 100 ||
      !Array.isArray(saved.endpoints) || (saved.mode === "osc" && !saved.endpoints.length))
    throw Error("Use a valid Cue settings object from get_remote.");
  saved.endpoints.forEach(validateEndpoint);
  return saved;
}

export function persistCueSettings(settings: CueSettings) {
  localStorage.setItem(key, JSON.stringify(checkedCueSettings(settings)));
}

export function readSettings(): CueSettings {
  try {
    const saved = checkedCueSettings(JSON.parse(localStorage.getItem(key) || "null"));
    if (!canSendOsc || (saved.mode === "lan" && !mobile)) saved.mode = "cloud";
    return saved;
  } catch { return { ...defaults, mode: "cloud", endpoints: [] }; }
}

function colours(element: HTMLElement, appearance: Appearance) {
  element.style.setProperty("--cue-bg", appearance.background);
  element.style.setProperty("--cue-fg", appearance.foreground);
  element.style.setProperty("--cue-alpha", String(appearance.opacity / 100));
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b;
}

export function applyAppearance(appearance: Appearance) {
  colours(document.body, appearance);
  // Labels and settings stay readable even when the arrows blend into the background.
  const bg = luminance(appearance.background), fg = luminance(appearance.foreground);
  const contrast = (Math.max(bg, fg) + .05) / (Math.min(bg, fg) + .05);
  const light = bg > .179;
  const ink = contrast >= 4.5 ? appearance.foreground : light ? "#000" : "#fff";
  document.body.style.setProperty("--cue-ink", ink);
  if (mobile) void SystemBars.setStyle({ style: light ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).then(() => {
    // On older Android WebViews the system bars sit outside the CSS viewport.
    if (Capacitor.getPlatform() === "android") return nativeCue.setBackground({ colour: appearance.background });
  }).catch(() => {});
}

function endpointFields(endpoint: Endpoint) {
  const group = document.createElement("fieldset");
  group.innerHTML = `<legend></legend><button type="button" class="remove-endpoint">Remove</button>
    <div class="osc-fields">
      <label>IP address<input name="host" placeholder="192.168.1.50" maxlength="15" autocapitalize="off"></label>
      <label>UDP port<input name="port" type="number" min="1" max="65535" inputmode="numeric"></label>
      <label>Next address<input name="next" maxlength="64" autocapitalize="off"></label>
      <label>Value<input aria-label="Next value" name="nextValue" maxlength="128" autocapitalize="off"></label>
      <label>Previous address<input name="previous" maxlength="64" autocapitalize="off"></label>
      <label>Value<input aria-label="Previous value" name="previousValue" maxlength="128" autocapitalize="off"></label>
    </div><button type="button" class="bitfocus-preset">Use Bitfocus Companion</button>`;
  const field = (name: string) => group.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  field("host").value = endpoint.host;
  field("port").value = String(endpoint.port);
  for (const cue of ["next", "previous"] as const) {
    field(cue).value = endpoint[cue].address;
    field(cue + "Value").value = endpoint[cue].argument;
  }
  group.querySelector<HTMLButtonElement>(".bitfocus-preset")!.onclick = () => {
    for (const cue of ["next", "previous"] as const) {
      field(cue).value = bitfocusOscAddresses[cue];
      field(cue + "Value").value = "1";
    }
  };
  return group;
}

function readEndpoint(group: HTMLFieldSetElement) {
  const value = (name: string) => group.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value.trim();
  const command = (name: string) => ({ address: value(name), argument: value(name + "Value") });
  const endpoint = { host: value("host"), port: Number(value("port")), next: command("next"), previous: command("previous") };
  validateEndpoint(endpoint);
  return endpoint;
}

export function mountCueSettings(root: HTMLElement, getSettings: () => CueSettings, save: (settings: CueSettings) => void) {
  const dialog = document.createElement("dialog");
  dialog.id = "cue-settings";
  dialog.setAttribute("aria-labelledby", "cue-settings-title");
  dialog.innerHTML = `<form autocomplete="off" autocorrect="off" spellcheck="false" novalidate>
    <div class="settings-bar">
      <button type="button" class="cancel">Cancel</button><h2 id="cue-settings-title" tabindex="-1" autofocus>Settings</h2><button type="submit">Save</button>
    </div>
    <div class="settings-content">
      <div class="mode-switch" role="radiogroup" aria-label="Mode">
        <label><input type="radio" name="mode" value="cloud"><span>Cloud</span></label>
        ${mobile ? '<label><input type="radio" name="mode" value="lan"><span>LAN</span></label>' : ""}
        <label><input type="radio" name="mode" value="osc" ${canSendOsc ? "" : "disabled"}><span>OSC</span></label>
      </div>
      <p class="hint cloud-hint">${canSendOsc ? "Send cues through your paired Cloud Channels." : "For direct OSC, use the iOS or Android app or Clikka Desktop. Browsers can’t send UDP."}</p>
      <p class="hint lan-hint" hidden>Connect to the same Wi-Fi as Clikka Desktop. Find this phone in its LAN channel and add it. For the laser pointer, select this phone under Pointer in Clikka Desktop.</p>
      <label class="tilt-control" hidden><input type="checkbox" name="tilt">Tilt phone to aim instead of dragging</label>
      <div class="osc-options" hidden>
        <p class="hint">Send directly over UDP without pairing.</p>
        <div class="osc-endpoints"></div>
        <p class="hint">Use Bitfocus Companion to send keyed Next and Previous cues with your remote name and ID. Other OSC values can be integers (1), decimals (1.0) or text. Leave blank for no argument.</p>
        <button class="add-endpoint" type="button">+ Add endpoint</button>
      </div>
      <div class="appearance-heading"><h3>Appearance</h3><button type="button" class="reset">Reset colours</button></div>
      <div class="colour-controls">
        <div>${["Background", "Foreground"].map(label => `<label>${label}<span class="colour-value"></span><input type="color" name="${label.toLowerCase()}" aria-label="${label} colour"></label>`).join("")}</div>
        <div class="cue-preview" aria-hidden="true"><svg viewBox="0 0 64 64"><path d="M12 8 52 32 12 56Z"/></svg><svg viewBox="0 0 64 64"><path d="M52 8 12 32 52 56Z"/></svg></div>
      </div>
      <label class="alpha-control"><span>Foreground opacity <span class="colour-value"></span></span><input type="range" aria-label="Foreground opacity" name="opacity" min="0" max="100"></label>
      ${mobile || desktop ? '<button type="button" data-app-updates>Check for updates</button>' : ""}
    </div>
    <p class="settings-error" role="alert"></p>
  </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form")!;
  const input = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  const lan = form.querySelector<HTMLInputElement>('[value="lan"]');
  const osc = form.querySelector<HTMLInputElement>('[value="osc"]')!;
  const endpoints = form.querySelector<HTMLElement>(".osc-endpoints")!;
  const error = form.querySelector<HTMLElement>(".settings-error")!;
  const groups = () => Array.from(endpoints.querySelectorAll("fieldset"));
  const appearance = () => ({ background: input("background").value, foreground: input("foreground").value, opacity: Number(input("opacity").value) });

  function numberEndpoints() {
    const list = groups();
    list.forEach((group, i) => {
      group.querySelector("legend")!.textContent = list.length === 1 ? "Endpoint" : `Endpoint ${i + 1}`;
      const remove = group.querySelector<HTMLButtonElement>(".remove-endpoint")!;
      remove.hidden = list.length === 1;
      remove.onclick = () => { group.remove(); error.textContent = ""; numberEndpoints(); };
    });
  }

  function preview() {
    error.textContent = "";
    form.querySelector<HTMLElement>(".osc-options")!.hidden = !osc.checked;
    form.querySelector<HTMLElement>(".cloud-hint")!.hidden = osc.checked || !!lan?.checked;
    form.querySelector<HTMLElement>(".lan-hint")!.hidden = !lan?.checked;
    form.querySelector<HTMLElement>(".tilt-control")!.hidden = !lan?.checked;
    colours(form, appearance());
    for (const name of ["background", "foreground", "opacity"]) {
      const field = input(name);
      field.closest("label")!.querySelector(".colour-value")!.textContent = field.value.toUpperCase() + (name === "opacity" ? "%" : "");
    }
  }
  function setColours(values: Appearance) {
    input("background").value = values.background;
    input("foreground").value = values.foreground;
    input("opacity").value = String(values.opacity);
    preview();
  }
  form.oninput = preview;
  form.querySelector<HTMLButtonElement>(".reset")!.onclick = () => setColours(defaults);
  form.querySelector<HTMLButtonElement>(".cancel")!.onclick = () => dialog.close();
  form.querySelector<HTMLButtonElement>(".add-endpoint")!.onclick = () => {
    const group = endpointFields(newEndpoint());
    endpoints.append(group);
    numberEndpoints();
    group.querySelector("input")!.focus();
    group.scrollIntoView({ block: "nearest" });
  };
  form.onsubmit = event => {
    event.preventDefault();
    const settings: CueSettings = { ...appearance(), mode: osc.checked ? "osc" : lan?.checked ? "lan" : "cloud", endpoints: getSettings().endpoints };
    if (input("tilt").checked) settings.tilt = true;
    if (osc.checked) {
      settings.endpoints = [];
      for (const [i, group] of groups().entries()) {
        try {
          const endpoint = readEndpoint(group);
          if (settings.endpoints.some(e => JSON.stringify(e) === JSON.stringify(endpoint))) throw Error("This endpoint is already listed.");
          settings.endpoints.push(endpoint);
        } catch (e) {
          error.textContent = `Endpoint ${i + 1} · ${(e as Error).message}`;
          group.scrollIntoView({ block: "center" });
          return;
        }
      }
    }
    try { persistCueSettings(settings); }
    catch { error.textContent = "Couldn’t save settings. Check storage on this device."; return; }
    dialog.close();
    save(settings);
  };
  function open() {
    const settings = getSettings();
    form.querySelector<HTMLInputElement>(`[value="${settings.mode}"]`)!.checked = true;
    input("tilt").checked = !!settings.tilt;
    endpoints.replaceChildren(...(settings.endpoints.length ? settings.endpoints : [newEndpoint()]).map(endpointFields));
    numberEndpoints();
    setColours(settings);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  root.querySelector<HTMLButtonElement>("#cue-settings-button")!.onclick = open;
  window.addEventListener("clikka:cue-settings", open);
  return dialog;
}
