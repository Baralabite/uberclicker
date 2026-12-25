import { deviceCommand, localControls } from "./local-control";
import { capabilities } from "./capabilities";
import { desktop } from "./native";
import { SerialTransport } from "./serial";
import { companionDownloads, mountInstall } from "./install";
import { mountSetup } from "./setup";
import { authorizeDevice, discoverDevices, type UsbDevice } from "./usb";

export function mountDevices(root: HTMLDivElement) {
  const preview = new URLSearchParams(location.search).has("preview");
  const supported = desktop || capabilities.configureDevices && SerialTransport.supported();
  root.innerHTML = `<main class="devices-page"><h1>Devices</h1>
    <div class="devices-layout"><aside aria-label="USB devices"><h2>Connected devices</h2>
      <div class="usb-list"></div><p class="usb-status hint" role="status"></p>
      ${supported ? `<button class="secondary" id="scan">Scan USB</button>${desktop ? "" : '<button class="text-button" id="authorize">Allow device</button>'}` : ""}
    </aside><div class="device-detail"><h2 class="device-title"></h2>
      <div class="device-modes" role="group" aria-label="Device settings" hidden>
        <button data-mode="configure">Configuration</button><button data-mode="flash">Flash</button>
      </div><p class="usb-connecting" role="status" hidden>Connecting…</p><div class="device-panel"><div class="configuration-panel"></div><div class="flash-panel"></div></div></div></div>${companionDownloads}</main>`;
  const list = root.querySelector<HTMLDivElement>(".usb-list")!;
  const status = root.querySelector<HTMLElement>(".usb-status")!;
  const title = root.querySelector<HTMLElement>(".device-title")!;
  const panel = root.querySelector<HTMLDivElement>(".device-panel")!;
  const configPanel = panel.querySelector<HTMLDivElement>(".configuration-panel")!;
  const flashPanel = panel.querySelector<HTMLDivElement>(".flash-panel")!;
  const spinner = root.querySelector<HTMLElement>(".usb-connecting")!;
  const downloads = root.querySelector<HTMLElement>('[aria-labelledby="companion-downloads-title"]');
  const modes = root.querySelector<HTMLElement>(".device-modes")!;
  let selected: UsbDevice | undefined;
  const names = new Map<string, string>();
  let mode: "configure" | "flash" = capabilities.canConfigureDevices ? "configure" : "flash";
  let setup: ReturnType<typeof mountSetup> | undefined, installer: ReturnType<typeof mountInstall> | undefined;
  let connectingId: string | undefined;
  let switching = false, flashLocked = false, scanning = false, flashDetached = false;
  function controls() {
    const connecting = connectingId ?? (setup?.probing ? selected?.id : undefined);
    spinner.hidden = !connecting;
    spinner.textContent = setup?.probing && !selected?.nativeUsb
      ? "Reading settings… If this M5 still runs Meshtastic, choose Flash."
      : "Connecting…";
    const locked = switching || flashLocked || setup?.locked;
    for (const button of list.querySelectorAll("button")) {
      button.disabled = !!locked;
      button.setAttribute("aria-busy", String(button.dataset.id === connecting));
      button.setAttribute("aria-pressed", String(button.dataset.id === selected?.id));
    }
    for (const button of modes.querySelectorAll("button")) {
      button.disabled = !!locked || (button.dataset.mode === "configure" && !capabilities.canConfigureDevices);
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    }
  }
  function show() {
    modes.hidden = !selected;
    const configuring = selected ? mode === "configure" : preview;
    title.hidden = configuring;
    const scanButton = root.querySelector<HTMLElement>("#scan");
    if (scanButton) scanButton.hidden = configuring;
    root.querySelector("h1")!.classList.toggle("sr-only", configuring);
    if (downloads) downloads.hidden = !!selected || preview;
    title.textContent = selected?.label ?? (preview ? "Sample device" : "Select a device");
    configPanel.hidden = !!selected && mode === "flash";
    flashPanel.hidden = !selected || mode !== "flash";
    if (!selected && !preview) {
      configPanel.textContent = supported ? "Connect a clicker or receiver with a USB data cable, then select it from the list." :
        "For USB access, open Devices in desktop Chrome over HTTPS or in Clikka Companion.";
    } else if (!setup && (!selected || capabilities.canConfigureDevices)) {
      setup = mountSetup(configPanel, selected, controls, name => {
        if (!selected || !name || names.get(selected.id) === name) return;
        names.set(selected.id, name);
        const row = Array.from(list.querySelectorAll("button")).find(b => b.dataset.id === selected?.id);
        if (row) row.textContent = deviceText(selected);
      });
    }
    controls();
  }
  async function releasePort() {
    await setup?.disconnect();
  }
  async function select(target: UsbDevice | undefined, next = mode) {
    const changed = flashDetached || selected?.id !== target?.id;
    if (switching || setup?.locked || flashLocked || (!changed && mode === next)) return;
    switching = true; panel.inert = true;
    connectingId = changed || (next === "configure" && !setup?.connected) ? target?.id : undefined;
    controls();
    try {
      if (changed) {
        await releasePort();
        setup = undefined;
        configPanel.replaceChildren();
      }
      installer?.dispose(); installer = undefined;
      flashPanel.replaceChildren();
      selected = target; mode = next; flashDetached = false;
      show();
      if (selected) {
        // The CH340 bridge is available even with non-Clikka firmware. Only native
        // USB receivers need board identification before the installer can open.
        if (selected.nativeUsb) await setup?.connect();
        else if (mode === "configure") void setup?.connect();
        else if (setup?.probing) await releasePort();
        if (mode === "flash" && selected.nativeUsb && !desktop) {
          flashPanel.textContent = "Use Clikka Companion on desktop to flash a T-Beam Supreme receiver.";
        } else if (mode === "flash" && selected.nativeUsb && setup?.boardId !== "tbeam_supreme_sx1262") {
          flashPanel.textContent = "Could not identify a T-Beam Supreme. Reconnect the receiver and read its configuration before flashing.";
        } else if (mode === "flash") installer = mountInstall(flashPanel, selected, setup?.role, releasePort, locked => {
          flashLocked = locked; controls();
        });
      }
    } catch (error) {
      status.textContent = String(error);
      if (!setup) { selected = undefined; show(); }
    } finally { connectingId = undefined; switching = false; panel.inert = false; controls(); }
  }
  async function scan() {
    if (!supported || scanning || (flashLocked && selected?.nativeUsb)) return;
    scanning = true;
    try {
      const devices = await discoverDevices();
      // Native USB changes ports while the ESP32-S3 bootloader is running.
      if (flashLocked && selected?.nativeUsb) return;
      for (const id of names.keys()) if (!devices.some(d => d.id === id)) names.delete(id);
      // Keep the buttons (and keyboard focus) stable between identical scans.
      const changed = devices.length !== list.children.length || devices.some((device, index) => {
        const row = list.children[index] as HTMLElement | undefined;
        return row?.dataset.id !== device.id || row?.textContent !== deviceText(device);
      });
      if (changed) {
        list.replaceChildren(...devices.map(d => {
          const button = document.createElement("button");
          button.dataset.id = d.id;
          button.textContent = deviceText(d);
          button.onclick = () => void select(d);
          return button;
        }));
      }
      status.textContent = devices.length ? "" : desktop ? "No compatible USB devices found." :
        "No devices listed. Choose Allow device to grant USB access.";
      if (selected && !devices.some(d => d.id === selected!.id)) {
        if (installer) {
          if (!flashDetached) installer.disconnected();
          flashDetached = true;
          status.textContent = "Device disconnected. Reconnect it and select it again.";
        } else {
          status.textContent = "Selected device disconnected.";
          await select(undefined);
        }
      } else if (flashDetached) {
        status.textContent = "Device reconnected. Select it again to reopen USB.";
      }
      controls();
    } catch (error) { status.textContent = `USB scan failed. ${String(error)}`; }
    finally { scanning = false; }
  }
  async function request(action: "read" | "apply" | "update", args: Record<string, unknown>) {
    // Release an idle editor using the same path as manual device switching.
    if (selected && !switching && !flashLocked && !setup?.locked) await select(undefined);
    if (switching || flashLocked || setup?.locked || selected) throw Error("Finish the USB edit or installation before using the port.");
    switching = true;
    controls();
    try { return await deviceCommand(action, args); }
    finally { switching = false; controls(); }
  }
  localControls({
    list_devices: async () => (await discoverDevices()).map(({ id, label, nativeUsb }) => ({ port: id, label, nativeUsb })),
    read_device: args => request("read", args),
    apply_device: args => request("apply", args),
    request_device_update: args => request("update", args),
    async open_installer({ port }) {
      const target = (await discoverDevices()).find(d => d.id === port);
      if (!target) throw Error("Choose a connected M5 or T-Beam Supreme.");
      if (switching || setup?.locked || flashLocked) throw Error("Finish the current USB operation first.");
      location.hash = "devices";
      await select(target, "flash");
      if (!installer || selected?.id !== port) throw Error("Could not open the firmware installer.");
      return { awaitingConfirmation: true };
    },
  });
  function deviceText(d: UsbDevice) {
    const name = names.get(d.id);
    if (desktop) return `${name || d.label}\n${d.id}`;
    return name ? `${name}\n${d.label}` : d.label;
  }
  modes.querySelectorAll<HTMLButtonElement>("button").forEach(b => {
    b.onclick = () => void select(selected, b.dataset.mode === "flash" ? "flash" : "configure");
  });
  root.querySelector("#scan")?.addEventListener("click", scan);
  root.querySelector("#authorize")?.addEventListener("click", async () => {
    try { await authorizeDevice(); await scan(); }
    catch (error) { if (!(error instanceof DOMException && error.name === "NotFoundError")) status.textContent = String(error); }
  });
  if (!supported) status.textContent = "USB discovery is unavailable here.";
  window.addEventListener("clikka:navigate", event => {
    if (root.hidden) {
      // Hand the port back to the channel listener without interrupting an edit or flash.
      if (desktop && mode === "configure" && selected && !setup?.locked) void select(undefined);
      return;
    }
    const requested = (event as CustomEvent).detail?.deviceMode;
    if (requested && (requested === "flash" || capabilities.canConfigureDevices)) {
      if (selected) void select(selected, requested); else mode = requested;
    }
    void scan();
  });
  if (supported) window.setInterval(() => {
    if (!root.hidden && !document.hidden) void scan();
  }, 2000);
  show();
}
