import { listen } from "@tauri-apps/api/event";
import { nativeInvoke as invoke } from "./native";
import { discoverDevices } from "./usb";
import { drawPointer, type Drawing, type Shape, type Style } from "./pointer-drawing";
import type { Point } from "./pointer-input";
import "./pointer.css";

type Phone = { pointer: boolean; transmitterId: string; transmitterName: string };
type Display = { id: string; name: string };
const sizes = { dot: 1.5, ring: 6, spotlight: 15 };
const storage = "clikka_pointer_v1";

export function mountPointer(root: HTMLDivElement) {
  root.innerHTML = `<main class="pointer-page">
    <div class="pointer-header"><h1>SuperPointer</h1><button id="pointer-toggle">Start output</button></div>
    <p class="hint" role="status" id="pointer-state"></p>
    <p class="notice error" role="alert" id="pointer-error"></p>
    <fieldset>
      <div class="pointer-source"><label>Control from<select id="pointer-source">
        <option value="phone">Phone on LAN</option><option value="preview">Desktop preview</option><option value="serial">USB serial · T-Beam</option>
      </select></label>
      <label id="pointer-device-label"><span>Phone</span><select id="pointer-device"></select></label>
      <button class="secondary" id="pointer-refresh">Refresh</button></div>
      <p class="hint" id="pointer-help"></p>
    </fieldset>
    <div class="pointer-design">
      <div class="pointer-slide">
        <svg viewBox="0 0 320 180" aria-hidden="true">
          <rect width="320" height="180" fill="#152c56"/>
          <path stroke="#42618a" d="M26 40H294M26 74H294M26 108H294M26 142H294"/>
          <path fill="#5880cd" d="M37 142V98H65V142M80 142V77H108V142M123 142V105H151V142M166 142V66H194V142M209 142V80H237V142M252 142V49H280V142"/>
          <path fill="none" stroke="#f1f7ff" stroke-width="3" stroke-linejoin="round" d="M51 88L94 60L137 82L180 44L223 61L266 29"/>
          <g fill="#ffffff">${[[51,88],[94,60],[137,82],[180,44],[223,61],[266,29]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="4"/>`).join("")}</g>
        </svg>
        <canvas aria-label="Pointer preview"></canvas>
      </div>
      <fieldset>
        <label>Style<select id="pointer-shape"><option value="dot">Dot</option><option value="ring">Halo</option><option value="spotlight">Spotlight</option></select></label>
        <div id="pointer-colours">
          <button type="button" aria-label="Red" data-colour="#ff3030"></button>
          <button type="button" aria-label="Green" data-colour="#24ee76"></button>
          <label>Custom<input type="color" id="pointer-colour" value="#ff3030"></label>
        </div>
        <label id="pointer-dimming" hidden>Dim outside<input id="pointer-dim" type="range" min="10" max="95" value="76"></label>
        <label>Size<input id="pointer-size" type="range" min="0.5" max="12" step="0.5" value="1.5"></label>
      </fieldset>
    </div>
    <fieldset class="pointer-outputs">
      <legend>Video outputs</legend>
      <div id="pointer-displays"></div>
      <label><input id="pointer-capture" type="checkbox">OBS capture window <small>Transparent · Clikka Pointer</small></label>
      <label><input id="pointer-ndi" type="checkbox">NDI® <small>1080p30 with alpha · Requires NDI 6 runtime</small></label>
      <label><input id="pointer-card" type="checkbox">DeckLink <small>1080p blue key · Dot or halo · Requires FFmpeg</small></label>
      <div id="pointer-hardware" hidden>
        <label>Output<select id="pointer-decklink"></select></label>
        <label>Frame rate<select id="pointer-rate">
          <option>25</option><option value="30000/1001">29.97</option><option>30</option>
          <option selected>50</option><option value="60000/1001">59.94</option><option>60</option>
        </select></label>
      </div>
    </fieldset>
  </main>`;
  const el = <T extends HTMLElement = HTMLInputElement>(id: string) => root.querySelector<T>("#pointer-" + id)!;
  const source = el<HTMLSelectElement>("source"), device = el<HTMLSelectElement>("device");
  const shape = el<HTMLSelectElement>("shape"), colour = el("colour"), radius = el("size"), dim = el("dim");
  const card = el("card"), decklink = el<HTMLSelectElement>("decklink"), capture = el("capture"), ndi = el("ndi");
  const canvas = root.querySelector("canvas")!, toggle = el<HTMLButtonElement>("toggle");
  const error = el("error"), state = el("state");
  let active = false, busy = false, revision = 0, timer: ReturnType<typeof setInterval> | undefined;
  let position: Point | null = null;
  let live: Drawing | null = null;
  const kind = () => shape.value as Shape;
  const style = (): Style => ({ shape: kind(), radius: Number(radius.value), dim: Number(dim.value),
    rgb: [1,3,5].map(i => parseInt(colour.value.slice(i, i + 2), 16)) });
  function draw() {
    drawPointer(canvas, active ? live : { point: position ?? { x: 180 / 320, y: 44 / 180 }, style: style() });
  }
  function updateDesign() {
    el("dimming").hidden = kind() !== "spotlight";
    el("colours").hidden = kind() === "spotlight";
    radius.max = kind() === "dot" ? "12" : "40";
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-colour]"))
      button.setAttribute("aria-pressed", String(button.dataset.colour === colour.value));
    draw();
  }
  try {
    const saved = JSON.parse(localStorage.getItem(storage) ?? "null");
    if (saved && Object.hasOwn(sizes, saved.shape)) {
      shape.value = saved.shape;
      colour.value = saved.colour;
      dim.value = saved.dim;
      updateDesign();
      radius.value = saved.radius;
    }
  } catch { /* Leave defaults in place. */ }
  shape.onchange = () => {
    radius.max = kind() === "dot" ? "12" : "40";
    radius.value = String(sizes[kind()]);
    updateDesign();
  };
  for (const control of [colour, radius, dim]) control.oninput = updateDesign;
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-colour]")) {
    button.style.backgroundColor = button.dataset.colour!;
    button.onclick = () => { colour.value = button.dataset.colour!; updateDesign(); };
  }
  const selected = () => Array.from(el("displays").querySelectorAll<HTMLInputElement>(":checked"), input => input.value);
  async function discoverPhones(current: number) {
    const phones = (await invoke<Phone[]>("lan_discover")).filter(phone => phone.pointer);
    if (current !== revision || root.hidden || source.value !== "phone" || active || busy) return;
    const previous = device.value;
    const choices = phones.map(phone => new Option(phone.transmitterName + " · " + phone.transmitterId.slice(-6), phone.transmitterId));
    if (!choices.length) {
      device.replaceChildren(new Option("Looking for phones…", ""));
      setTimeout(() => void discoverPhones(current).catch(showError), 1000);
    } else {
      device.replaceChildren(...choices);
      if (choices.some(option => option.value === previous)) device.value = previous;
      else if (choices.length > 1) device.prepend(new Option("Choose a phone", "", true, true));
    }
  }
  function showError(e: unknown) { error.textContent = String(e); }
  async function refresh() {
    const current = ++revision;
    const mode = source.value;
    el("device-label").hidden = mode === "preview";
    el("device-label").querySelector("span")!.textContent = mode === "phone" ? "Phone" : "USB port";
    el("help").textContent = mode === "phone" ? "On your phone, choose LAN in Cue settings. Select it here, start output, then hold and drag to point."
      : mode === "serial" ? "Requires firmware sending POINTER frames at 115200 baud. Disconnect other USB sessions first."
      : "Hold and drag over the preview to test the selected outputs.";
    error.textContent = "";
    const previous = device.value;
    device.replaceChildren(new Option("Looking for devices…", ""));
    try {
      const displays = await invoke<Display[]>("pointer_displays");
      if (current !== revision) return;
      const checked = selected();
      el("displays").replaceChildren(...displays.map(({ name, id }, i) => {
        const label = document.createElement("label"), box = document.createElement("input");
        box.type = "checkbox"; box.value = id; box.checked = checked.includes(id);
        label.append(box, `Display ${i + 1} · ${name}`);
        return label;
      }));
      if (mode === "phone") await discoverPhones(current);
      if (mode === "serial") {
        const ports = await discoverDevices();
        if (current !== revision) return;
        device.replaceChildren(new Option(ports.length ? "Choose a port" : "No compatible ports", ""),
          ...ports.map(p => new Option(p.label + " · " + p.id, p.id)));
        if (ports.some(port => port.id === previous)) device.value = previous;
      }
      if (current !== revision) return;
      if (card.checked) await loadCards();
    } catch (e) { if (current === revision) error.textContent = String(e); }
  }
  async function loadCards() {
    decklink.replaceChildren();
    try {
      const cards = await invoke<string[]>("pointer_decklinks");
      decklink.replaceChildren(...cards.map(card => new Option(card, card)));
    } catch (e) { if (card.checked) error.textContent = String(e); }
  }
  card.onchange = () => {
    error.textContent = "";
    el("hardware").hidden = !card.checked;
    if (card.checked) void loadCards();
  };
  source.onchange = () => void refresh();
  el("refresh").onclick = () => void refresh();
  function controls() {
    root.querySelectorAll("fieldset").forEach(group => { group.disabled = active || busy; });
    toggle.disabled = busy;
    toggle.textContent = active ? "Stop output" : "Start output";
    toggle.classList.toggle("secondary", active);
    canvas.classList.toggle("interactive", !active || source.value === "preview");
    draw();
  }
  async function status() {
    if (busy) return;
    const current = revision;
    const result = await invoke<[string, string[]] | null>("pointer_status");
    if (busy || current !== revision) return;
    if (!!result !== active) {
      active = !!result;
      live = null;
      controls();
    }
    state.textContent = result?.[0] ?? "";
    if (result) error.textContent = result[1].join(" ");
  }
  toggle.onclick = async () => {
    if (!active && source.value !== "preview" && !device.value) {
      error.textContent = "Select a device or choose Desktop preview.";
      return;
    }
    busy = true; revision++;
    controls();
    error.textContent = "";
    try {
      if (active) await invoke("pointer_stop");
      else {
        if (card.checked && !decklink.value) throw Error("Refresh and select a DeckLink device.");
        const options = {
          source: source.value === "preview" ? "preview" : { [source.value]: device.value },
          style: style(), displays: selected(), capture: capture.checked, ndi: ndi.checked,
          decklink: card.checked ? { name: decklink.value, rate: el("rate").value } : null,
        };
        await invoke("pointer_start", { options });
        try { localStorage.setItem(storage, JSON.stringify({ ...options.style, colour: colour.value })); } catch { /* Optional preference */ }
      }
      active = !active;
      live = null;
    } catch (e) { error.textContent = String(e); }
    finally { busy = false; controls(); void status().catch(showError); }
  };

  let hold: number | undefined, repeat: ReturnType<typeof setInterval>;
  const send = () => void invoke("pointer_preview", { point: position }).catch(e => { error.textContent = String(e); });
  function move(event: PointerEvent) {
    if (hold !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    position = { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
    if (active) send(); else draw();
  }
  function release() {
    if (hold === undefined) return;
    clearInterval(repeat);
    hold = undefined; position = null;
    if (active) send(); else draw();
  }
  canvas.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || (active && source.value !== "preview")) return;
    hold = event.pointerId;
    canvas.setPointerCapture(hold);
    move(event);
    if (active) repeat = setInterval(send, 150);
  };
  canvas.onpointermove = move;
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = event => { if (event.pointerId === hold) release(); };
  window.addEventListener("blur", release);
  new ResizeObserver(draw).observe(canvas);
  void listen<Drawing>("clikka-pointer", ({ payload }) => {
    live = payload;
    if (active && !root.hidden) draw();
  });
  window.addEventListener("clikka:navigate", () => {
    clearInterval(timer);
    if (root.hidden) { revision++; release(); return; }
    if (!active) void refresh();
    void status().catch(showError);
    timer = setInterval(() => void status().catch(showError), 1000);
  });
  updateDesign();
  controls();
}
