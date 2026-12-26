import { mountPointerInput } from "./pointer-input";
import { localControls } from "./local-control";
import { readRemoteIdentity, saveRemoteIdentity } from "./remote-identity";
import { capabilities } from "./capabilities";
import { desktop, mobile, nativeCue } from "./native";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { destination, storedDestinations, SenderClient, type Destination, type SenderState } from "./sender-client";
import { applyAppearance, mountCueSettings, readSettings, persistCueSettings, type CueSettings } from "./cue-settings";
import { sendOsc, type Cue } from "./osc";
import "./sender.css";

const STORAGE = "clikka_cloud_destinations_v1";
const LEGACY_STORAGE = "uberclicker_cloud_destinations_v1";
const PAIRING_STORAGE = "clikka_pairing_code_v1";
const randomHex = (size: number) => Array.from(crypto.getRandomValues(new Uint8Array(size)), b => b.toString(16).padStart(2, "0")).join("");
const validCode = (code: unknown): code is string => typeof code === "string" && /^[A-Z2-9]{8}$/.test(code);
const formatCode = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;
const apiRoot = !desktop && capabilities.accountInApp && ["localhost", "127.0.0.1"].includes(location.hostname) ? "" : "https://api.clikka.org";

export function mountSender(root: HTMLDivElement) {
  let identity = readRemoteIdentity(mobile ? "Phone clicker" : desktop ? "Computer clicker" : "Web clicker");
  let settings = readSettings(), oscSending = false, oscError = "";
  let registration: AbortController | undefined, pairing: AbortController | undefined;
  const direct = () => settings.mode !== "cloud";
  const lan = () => settings.mode === "lan";
  let lanStatus = { ready: false, receivers: 0, pointers: 0, error: "" };
  let lanIdentity = "", lanOperation = Promise.resolve(), lanTimer: ReturnType<typeof setInterval> | undefined;
  let lanBoot = randomHex(4), lanSequence = 0;
  applyAppearance(settings);
  let destinations: Destination[] = [], selected = "", busy = false, nativeActive = true, initialized = false, paired = false;
  let pairingCache: { room: string; code: string } | undefined, pairingLoading = false, unconfirmedRoom = "";
  let invitation: string | null = null, invitedTarget: Destination | undefined, registrationVersion = 0;
  let error = "", reconnect: ReturnType<typeof setTimeout> | undefined;
  let live: SenderState = { connected: false, busy: false, receivers: 0, message: "Connecting…" };
  const current = () => destinations.find(d => d.room === selected);
  const persistentCode = () => !live.unlinked && unconfirmedRoom !== selected && pairingCache?.room === selected ? pairingCache.code : "";
  const shownCode = () => live.unlinked || unconfirmedRoom === selected ? "" : persistentCode() || (pairingLoading ? "" : live.pairingCode || "");
  const foreground = () => !root.hidden && nativeActive && document.visibilityState !== "hidden";
  const client = new SenderClient(state => {
    live = state;
    if (state.linked !== undefined) paired = state.linked;
    // Saved legacy connections have no account-link message.
    else if (state.connected && state.receivers > 0) paired = true;
    if (state.unlinked) { paired = false; error = "Clicker unlinked. Retry to get a new pairing code."; }
    update();
  }, undefined, undefined, () => identity);
  root.innerHTML = `<main class="sender-page" aria-label="Cue">
    <div class="cue-toolbar">
      <button type="button" id="cue-settings-button" aria-haspopup="dialog" aria-label="Settings">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M3 7h4m5 0h9M3 17h9m5 0h4"/><circle cx="9.5" cy="7" r="2.5"/><circle cx="14.5" cy="17" r="2.5"/>
        </svg><span id="cue-mode"></span>
      </button>
      <button type="button" id="cue-pointer" hidden disabled aria-pressed="false" aria-label="Hold to point">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="currentColor"/></svg>
        Hold to point
      </button>
      <button type="button" id="cue-id-button" aria-haspopup="dialog">Device</button>
      <span id="osc-target" hidden></span>
    </div>
    <div class="cue-notices">${mobile ? '<button class="cue-update-notice" type="button" data-app-updates data-update-notice hidden>Update available</button>' : ""}
    <p id="osc-error" role="alert" hidden></p><p id="lan-status" role="status" aria-live="polite" hidden></p></div>
    <div id="link-code-panel">${capabilities.rememberRemoteDestinations ? `<p class="pairing-instruction">Enter this code in Clikka Desktop to pair your phone.</p>` : ""}<output id="link-code" aria-label="Pairing code" aria-live="polite">…</output><p id="sender-error" role="alert" hidden></p><button id="sender-retry" type="button" hidden>Retry</button>${capabilities.rememberRemoteDestinations ? `<a class="cue-privacy" href="https://clikka.org/privacy.html" target="_blank" rel="noopener">Privacy policy</a>` : ""}</div>
    <div class="cue-buttons" aria-label="Presentation controls" hidden>
      <button type="button" data-click="next" aria-label="Next" aria-describedby="send-message"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="M12 8 52 32 12 56Z"/></svg></button>
      <button type="button" data-click="previous" aria-label="Previous" aria-describedby="send-message"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="M52 8 12 32 52 56Z"/></svg></button>
    </div><p id="send-message" class="sr-only" role="status" aria-live="polite"></p>
    <dialog id="cue-id-dialog" class="account-dialog" aria-labelledby="cue-id-title">
      <div class="section-heading"><h2 id="cue-id-title">Remote device</h2><button type="button" class="text" id="close-cue-id">Close</button></div>
      <form id="remote-identity-form"><label>Device name<input id="remote-name" required maxlength="80"></label><label>Device ID<output id="remote-id"></output></label><button type="submit">Save name</button></form>
      <div id="remote-pairing"><h3>Pairing code</h3><output id="cue-pairing-id" aria-label="Pairing code"></output>
      <p>Enter this code in Clikka Desktop to add this clicker.</p>
      <p class="hint">Roll the pairing code for future pairing. Existing listeners stay linked.</p>
      <button type="button" id="roll-cue-id">Roll pairing code</button></div><p id="cue-id-message" role="status" aria-live="polite"></p>
    </dialog>
  </main>`;
  const codePanel = root.querySelector<HTMLElement>("#link-code-panel")!;
  const code = root.querySelector<HTMLElement>("#link-code")!;
  const controls = root.querySelector<HTMLElement>(".cue-buttons")!;
  const status = root.querySelector<HTMLElement>("#send-message")!;
  const failure = root.querySelector<HTMLElement>("#sender-error")!;
  const retry = root.querySelector<HTMLButtonElement>("#sender-retry")!;
  const identityButton = root.querySelector<HTMLButtonElement>("#cue-id-button")!;
  const identityDialog = root.querySelector<HTMLDialogElement>("#cue-id-dialog")!;
  const identityValue = root.querySelector<HTMLOutputElement>("#cue-pairing-id")!;
  const remoteName = root.querySelector<HTMLInputElement>("#remote-name")!;
  const saveName = root.querySelector<HTMLButtonElement>("#remote-identity-form button")!;
  const remoteId = root.querySelector<HTMLOutputElement>("#remote-id")!;
  const remotePairing = root.querySelector<HTMLElement>("#remote-pairing")!;
  const roll = root.querySelector<HTMLButtonElement>("#roll-cue-id")!;
  const identityMessage = root.querySelector<HTMLElement>("#cue-id-message")!;
  const modeLabel = root.querySelector<HTMLElement>("#cue-mode")!;
  const oscTarget = root.querySelector<HTMLElement>("#osc-target")!;
  const oscFailure = root.querySelector<HTMLElement>("#osc-error")!;
  const lanLabel = root.querySelector<HTMLElement>("#lan-status")!;
  const pointer = root.querySelector<HTMLButtonElement>("#cue-pointer")!;
  const stopPointer = mountPointerInput(pointer, () => !!settings.tilt, sample => nativeCue.lanPointer(sample),
    message => { oscError = message; update(); });
  function changeSettings(next: CueSettings) {
    const changed = next.mode !== settings.mode;
    settings = next;
    applyAppearance(settings);
    oscError = "";
    if (changed && direct()) {
      registrationVersion++;
      registration?.abort();
      pairing?.abort();
      client.disconnect();
    }
    lifecycle();
  }
  const settingsDialog = mountCueSettings(root, () => settings, changeSettings);
  function update() {
    if (!status) return;
    const local = direct(), localLan = lan(), osc = settings.mode === "osc";
    modeLabel.textContent = localLan ? "LAN" : osc ? "OSC" : "Cloud";
    remotePairing.hidden = local;
    oscTarget.hidden = !osc;
    lanLabel.hidden = !localLan;
    pointer.hidden = !mobile || !localLan;
    pointer.disabled = pointer.hidden || !foreground() || !lanStatus.ready || !lanStatus.pointers;
    if (pointer.disabled) stopPointer();
    const lanMessage = lanStatus.error || (lanStatus.ready
      ? lanStatus.pointers ? (lanStatus.receivers ? "Pointer and cues connected" : "Pointer connected · No cue listeners")
      : lanStatus.receivers ? `${lanStatus.receivers} LAN listener${lanStatus.receivers === 1 ? "" : "s"} connected` : "Discoverable on Wi-Fi · Open Pointer or LAN in Clikka Desktop"
      : "Starting LAN discovery…");
    if (lanLabel.textContent !== lanMessage) lanLabel.textContent = lanMessage;
    if (osc) {
      const [first] = settings.endpoints;
      oscTarget.textContent = settings.endpoints.length === 1 ? `${first.host}:${first.port}` : `${settings.endpoints.length} endpoints`;
    }
    oscFailure.hidden = !local || !oscError;
    oscFailure.textContent = oscError;
    status.textContent = localLan ? lanLabel.textContent : osc ? (oscSending ? "Sending OSC…" : "OSC mode") : live.message;
    codePanel.hidden = local || paired; controls.hidden = !local && !paired;
    const pairingCode = shownCode();
    const formatted = pairingCode ? formatCode(pairingCode) : "…";
    code.textContent = formatted;
    code.hidden = !!error;
    failure.hidden = !error; failure.textContent = error;
    retry.hidden = !error; retry.disabled = busy;
    identityButton.textContent = pairingCode && !local ? `Pair ${formatted}` : "Device";
    if (identityValue.value !== formatted) identityValue.value = formatted;
    saveName.disabled = busy || live.busy || oscSending;
    roll.disabled = pairingLoading || busy || !current() || !!live.unlinked || !navigator.onLine;
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-click]"))
      button.disabled = !foreground() || (localLan ? oscSending || !lanStatus.ready || !lanStatus.receivers : osc ? oscSending : busy || live.busy || !live.connected || !live.receivers);
    if (local) {
      clearTimeout(reconnect); reconnect = undefined;
      return;
    }
    if (reconnect && (invitation || error || live.connected || live.connecting || !foreground())) { clearTimeout(reconnect); reconnect = undefined; }
    if (!reconnect && !invitation && !error && current() && foreground() && navigator.onLine && !busy && !live.connected && !live.connecting && !live.unlinked)
      reconnect = setTimeout(() => { reconnect = undefined; connect(); }, 3000);
  }
  async function requestPairingCode(target: Destination, rollCode: boolean) {
    const controller = pairing = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`${apiRoot}/v1/clickers/${target.room}/pairing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: target.token, roll: rollCode }), signal: controller.signal });
      const data = await response.json();
      if (!response.ok || !validCode(data.code)) throw Error(data.error || "Could not get the pairing code. Please retry.");
      return data.code;
    } finally { clearTimeout(timeout); }
  }
  async function loadPairingCode(rollCode = false) {
    const target = current(), version = registrationVersion;
    if (direct() || !target || pairingLoading || !navigator.onLine || live.unlinked) return;
    pairingLoading = true;
    if (rollCode) unconfirmedRoom = target.room;
    identityMessage.textContent = rollCode ? "Rolling pairing code…" : "";
    update();
    try {
      if (rollCode && capabilities.rememberRemoteDestinations) {
        try {
          const { SecureStorage } = await import("@aparajita/capacitor-secure-storage");
          await SecureStorage.remove(PAIRING_STORAGE, false);
        } catch { /* The new code can still be requested from the relay. */ }
      }
      if (version !== registrationVersion) return;
      let nextCode: string;
      try { nextCode = await requestPairingCode(target, rollCode); }
      catch (error) {
        if (!rollCode || version !== registrationVersion) throw error;
        nextCode = await requestPairingCode(target, false);
        identityMessage.textContent = "Roll could not be confirmed. Showing the current code.";
      }
      if (version !== registrationVersion || selected !== target.room || live.unlinked) return;
      pairingCache = { room: target.room, code: nextCode };
      unconfirmedRoom = "";
      if (rollCode && identityMessage.textContent === "Rolling pairing code…") identityMessage.textContent = "Pairing code changed.";
      if (capabilities.rememberRemoteDestinations) {
        try {
          const { SecureStorage, KeychainAccess } = await import("@aparajita/capacitor-secure-storage");
          await SecureStorage.set(PAIRING_STORAGE, pairingCache, false, false, KeychainAccess.whenUnlockedThisDeviceOnly);
        } catch { identityMessage.textContent = "Could not save the current code for offline use."; }
      }
    } catch (error) {
      if (version === registrationVersion && selected === target.room) identityMessage.textContent = error instanceof Error ? error.message : "Could not get the pairing code. Please retry.";
    } finally {
      pairing = undefined; pairingLoading = false; update();
      if (current() && (version !== registrationVersion || selected !== target.room) && foreground()) void loadPairingCode();
    }
  }
  async function persist() {
    if (!capabilities.rememberRemoteDestinations) return;
    const { SecureStorage, KeychainAccess } = await import("@aparajita/capacitor-secure-storage");
    await SecureStorage.set(STORAGE, { v: 1, destinations, selected }, false, false, KeychainAccess.whenUnlockedThisDeviceOnly);
  }
  function connect() {
    const target = current();
    if (!direct() && target && foreground() && navigator.onLine) {
      client.connect(target);
      void loadPairingCode();
    }
  }
  async function start() {
    if (direct() || busy || !foreground()) return;
    const version = registrationVersion;
    busy = true; error = ""; update();
    try {
      if (!initialized && capabilities.rememberRemoteDestinations) {
        const { SecureStorage } = await import("@aparajita/capacitor-secure-storage");
        const savedData = await SecureStorage.get(STORAGE, false, false);
        const data = savedData ?? await SecureStorage.get(LEGACY_STORAGE, false, false);
        if (data !== null) {
          const saved = data as Record<string, unknown>;
          if (saved.v !== 1) throw Error("Saved connection could not be read. Unlock your phone and retry.");
          destinations = storedDestinations(saved.destinations);
          selected = destinations.find(d => d.room === saved.selected)?.room ?? destinations[0]?.room ?? "";
          if (savedData === null) await persist();
        }
        try {
          const cached = await SecureStorage.get(PAIRING_STORAGE, false, false) as { room?: unknown; code?: unknown } | null;
          if (cached?.room === selected && validCode(cached.code)) pairingCache = { room: selected, code: cached.code };
        } catch { /* The current code can be recovered from the relay. */ }
      }
      initialized = true;
      if (version !== registrationVersion || !foreground() || !navigator.onLine) return;
      if (live.unlinked) { destinations = destinations.filter(d => d.room !== selected); selected = ""; await persist(); }
      if (version !== registrationVersion) return;
      if (invitation || !current()) {
        const name = identity.transmitterName;
        if (invitation && !invitedTarget) {
          invitedTarget = { room: randomHex(16), token: randomHex(32), name };
        }
        registration = new AbortController();
        const response = await fetch(`${apiRoot}/v1/clickers`, { signal: registration.signal, method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, transmitterId: identity.transmitterId, ...(invitation ? { invite: invitation, id: invitedTarget!.room, token: invitedTarget!.token } : {}) }) });
        const data = await response.json();
        if (version !== registrationVersion) return;
        if (!response.ok) throw Error(data.error || "Could not get a pairing code. Check your connection and retry.");
        const target = destination(JSON.stringify(data), name);
        const previous = destinations, previousSelected = selected;
        destinations = [...destinations.filter(d => d.room !== target.room), target]; selected = target.room;
        try { await persist(); } catch { destinations = previous; selected = previousSelected; throw Error("Could not save this clicker. Unlock your phone and retry."); }
        invitation = null; invitedTarget = undefined;
      }
      connect();
    } catch (e) { if (version === registrationVersion) error = e instanceof Error ? e.message : "Could not connect. Please retry."; }
    finally { registration = undefined; busy = false; update(); if (version !== registrationVersion) void start(); }
  }
  retry.onclick = () => void start();
  identityButton.onclick = () => {
    remoteName.value = identity.transmitterName;
    remoteId.value = identity.transmitterId;
    identityMessage.textContent = "";
    identityDialog.showModal();
    if (!direct() && !persistentCode() && !pairingLoading) void loadPairingCode();
  };
  root.querySelector<HTMLButtonElement>("#close-cue-id")!.onclick = () => identityDialog.close();
  root.querySelector<HTMLFormElement>("#remote-identity-form")!.onsubmit = event => {
    event.preventDefault();
    const next = { ...identity, transmitterName: remoteName.value.trim() };
    try {
      saveRemoteIdentity(next);
      identity = next;
      if (!direct() && current() && !live.unlinked) connect();
      if (lan()) syncLan();
      identityMessage.textContent = "Device name saved.";
    } catch (error) { identityMessage.textContent = String(error); }
  };
  roll.onclick = () => void loadPairingCode(true);
  async function send(cue: Cue) {
    if (live.busy || busy || oscSending) throw Error("Wait for the current cue or connection.");
    if (!direct()) return { status: await client.click(cue), button: cue };
    const request = settings;
    oscSending = true; oscError = ""; update();
    try {
      if (request.mode === "lan") {
        if (lanSequence === 0xffffffff) { lanBoot = randomHex(4); lanSequence = 0; }
        const idempotencyKey = `${identity.transmitterId}:${lanBoot === "00000000" ? "00000001" : lanBoot}:${(++lanSequence).toString(16).padStart(8, "0")}`;
        const sent = await nativeCue.lanSend({ button: cue, idempotencyKey });
        if (!sent.receivers) throw Error("No LAN listeners are connected.");
      } else await sendOsc(request.endpoints, cue, undefined, identity);
      return { status: "submitted", button: cue };
    } catch (e) {
      if (request === settings) oscError = String(e);
      throw e;
    } finally { oscSending = false; update(); }
  }
  localControls({
    get_remote: () => ({ identity, settings, connected: lan() ? lanStatus.ready : live.connected, receivers: lan() ? lanStatus.receivers : live.receivers, paired }),
    configure_remote(args) {
      if (settingsDialog.open || oscSending || live.busy) throw Error("Finish the current Cue operation first.");
      const next = args.settings as CueSettings;
      if (next.mode === "lan" && !mobile) throw Error("LAN remote mode is available on the mobile app.");
      persistCueSettings(next);
      changeSettings(next);
    },
    rename_remote({ name }) {
      const next = { ...identity, transmitterName: String(name).trim() };
      saveRemoteIdentity(next);
      identity = next;
      if (!direct() && current() && !live.unlinked) connect();
      if (lan()) syncLan();
    },
    send_remote_cue: ({ button }) => send(button as Cue),
    async roll_pairing_code() {
      if (direct() || roll.disabled) throw Error("Connect the Cue remote first.");
      await loadPairingCode(true);
      if (identityMessage.textContent !== "Pairing code changed.") throw Error("Could not confirm code rotation.");
    },
  });
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-click]")) button.onclick = () => {
    if (button.disabled || !foreground() || pointer.getAttribute("aria-pressed") === "true") return;
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    const cue = button.dataset.click as Cue;
    void send(cue).catch(e => {
      live.message = e instanceof Error ? e.message : "Delivery is unconfirmed."; update();
    });
  };
  function syncLan() {
    // Serialize native server changes, including rapid mode switches and name changes.
    lanOperation = lanOperation.then(async () => {
      const desired = lan() && foreground() ? JSON.stringify(identity) : "";
      if (desired !== lanIdentity) {
        if (lanIdentity) await nativeCue.lanStop();
        lanIdentity = "";
        lanStatus = { ready: false, receivers: 0, pointers: 0, error: "" };
        if (desired) {
          await nativeCue.lanStart(JSON.parse(desired));
          lanIdentity = desired;
        }
      }
      if (lanIdentity) {
        const next = await nativeCue.lanStatus();
        lanStatus = { ...next, error: next.error ?? "" };
        if (next.error) { await nativeCue.lanStop(); lanIdentity = ""; }
      }
      update();
    }).catch(error => { lanStatus = { ready: false, receivers: 0, pointers: 0, error: String(error) }; update(); });
  }
  function lifecycle() {
    if (mobile) {
      syncLan();
      if (lan() && foreground()) lanTimer ??= setInterval(syncLan, 1000);
      else { clearInterval(lanTimer); lanTimer = undefined; }
    }
    // Local Wi-Fi can carry UDP even when the device reports no internet.
    if (direct()) { update(); return; }
    if (!foreground() || !navigator.onLine) client.disconnect("Remote control paused while offline or in background.");
    if (foreground() && (!initialized || (navigator.onLine && !live.connected && !live.connecting))) void start();
    update();
  }
  document.addEventListener("visibilitychange", lifecycle);
  window.addEventListener("offline", lifecycle);
  window.addEventListener("online", lifecycle);
  window.addEventListener("clikka:navigate", event => {
    if (root.hidden) { identityDialog.close(); settingsDialog.close(); }
    const invite = (event as CustomEvent<{ invite: string | null }>).detail?.invite;
    if (invite) { invitation = invite; invitedTarget = undefined; registrationVersion++; paired = false; client.disconnect(); }
    lifecycle();
  });
  window.addEventListener("pagehide", () => { if (mobile) { nativeActive = false; clearInterval(lanTimer); lanTimer = undefined; syncLan(); } client.disconnect(); if (reconnect) clearTimeout(reconnect); reconnect = undefined; });
  if (capabilities.rememberRemoteDestinations) void import("@capacitor/app").then(({ App }) => App.addListener("appStateChange", state => { nativeActive = state.isActive; lifecycle(); }));
  update();
}
