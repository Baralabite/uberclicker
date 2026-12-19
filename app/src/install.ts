import "./install.css";
import { desktop } from "./native";
import type { UsbDevice } from "./usb";
import { firmwareBytes } from "./native-flash";

export const companionDownloads = desktop ? "" : `<section aria-labelledby="companion-downloads-title">
      <h2 id="companion-downloads-title">Clikka Companion</h2>
      <p>Receive Cloud Channel cues for keyboard, OSC and Bitfocus Companion output.</p>
      <ul class="companion-downloads">
        <li><a href="https://github.com/Baralabite/uberclicker/releases?q=companion-build"><strong>Download for macOS</strong><span>Apple silicon &amp; Intel · .dmg</span></a></li>
        <li><a href="https://github.com/Baralabite/uberclicker/releases?q=companion-build"><strong>Download for Windows</strong><span>x64 · .exe installer</span></a></li>
        <li><a href="https://github.com/Baralabite/uberclicker/releases?q=companion-build"><strong>Download for Linux</strong><span>x64 · .deb or .AppImage</span></a></li>
      </ul>
      <p class="hint">Links open GitHub Releases. Choose the latest Clikka Companion preview and expand Assets for your installer. Preview builds are unsigned; your operating system may show a security warning or block installation.</p>
    </section>`;

export function mountInstall(root: HTMLDivElement, usb: UsbDevice, role: "tx" | "rx" | undefined, releasePort: () => Promise<void>, onLock: (locked: boolean) => void) {
  const installer = {
    port: usb.flashPort, board: usb.nativeUsb ? "tbeam_supreme_sx1262" : "thinknode_m5", role, releasePort, bytes: desktop ? firmwareBytes : undefined,
    onLock(locked: boolean) {
      if (window.clikkaInstaller === installer) onLock(locked);
    },
    onResize(height: number) {
      if (window.clikkaInstaller === installer && Number.isFinite(height) && height > 0 && height <= 10000) {
        frame.style.height = `${Math.ceil(height) + 2}px`;
      }
    },
  };
  window.clikkaInstaller = installer;
  root.innerHTML = '<iframe class="firmware-installer" title="Flash firmware" src="./installer/index.html" allow="serial"></iframe>';
  const frame = root.querySelector<HTMLIFrameElement>("iframe")!;
  return {
    disconnected() { frame.contentWindow?.dispatchEvent(new Event("clikka:usb-disconnect")); },
    dispose() { delete window.clikkaInstaller; },
  };
}
declare global {
  interface Window { clikkaInstaller?: { board: string; port: UsbDevice["flashPort"]; bytes?: typeof firmwareBytes; role?: "tx" | "rx"; releasePort: () => Promise<void>; onLock: (locked: boolean) => void; onResize: (height: number) => void }; }
}
