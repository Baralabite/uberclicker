import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { desktop, mobile, nativeCue } from "./native";

const appleAppId = 6829728537;
const bundleId = "com.uberclicker.app";

export function compareStoreVersions(left: string, right: string): number {
  if (!/^\d+(?:\.\d+)*$/.test(left) || !/^\d+(?:\.\d+)*$/.test(right)) {
    throw Error("Invalid store version");
  }
  const a = left.split(".").map(Number), b = right.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export function appStoreVersion(data: unknown): string {
  const response = data as { results?: { trackId?: number; bundleId?: string; version?: string }[] };
  const app = response?.results?.find(app => app.trackId === appleAppId && app.bundleId === bundleId);
  if (!app?.version || !/^\d+(?:\.\d+)*$/.test(app.version)) throw Error("App Store version unavailable");
  return app.version;
}

export function mountAppUpdates() {
  if ((!desktop && !mobile) || new URLSearchParams(location.search).has("preview")) return;

  const dialog = document.createElement("dialog");
  dialog.className = "account-dialog";
  dialog.setAttribute("aria-labelledby", "update-title");
  dialog.innerHTML = `<div class="section-heading"><h2 id="update-title">Software updates</h2><button type="button" class="text" data-close>Close</button></div>
    <p data-installed></p><p data-result role="status" aria-live="polite"></p>
    <button type="button" class="secondary" data-check>Check for updates</button>
    <button type="button" data-install hidden>${desktop ? "Download and restart" : "Open app store"}</button>`;
  document.body.append(dialog);
  const installed = dialog.querySelector<HTMLElement>("[data-installed]")!;
  const result = dialog.querySelector<HTMLElement>("[data-result]")!;
  const checkButton = dialog.querySelector<HTMLButtonElement>("[data-check]")!;
  const installButton = dialog.querySelector<HTMLButtonElement>("[data-install]")!;
  const closeButton = dialog.querySelector<HTMLButtonElement>("[data-close]")!;
  let available = false, busy = false, installing = false;
  let update: Update | null = null;
  const notice = document.querySelector<HTMLButtonElement>("[data-update-notice]");

  function controls() {
    checkButton.disabled = busy;
    closeButton.disabled = installing;
    installButton.hidden = !available;
    installButton.disabled = busy;
    if (notice) notice.hidden = !available;
  }

  async function refresh() {
    if (busy) return;
    busy = true;
    available = false;
    controls();
    result.textContent = "Checking for updates…";
    try {
      if (desktop) {
        installed.textContent = "Installed version " + await getVersion();
        if (update) { await update.close(); update = null; }
        update = await check({ timeout: 15000 });
        available = !!update;
        result.textContent = update ? `Version ${update.version} is available. Clikka Desktop will restart after installation.` : "You’re up to date.";
      } else {
        const { App } = await import("@capacitor/app");
        const info = await App.getInfo();
        installed.textContent = `Installed version ${info.version} (build ${info.build})`;
        if (Capacitor.getPlatform() === "ios") {
          const storefront = await nativeCue.getStorefront();
          const country = storefront.country || "AU";
          const response = await CapacitorHttp.get({
            url: "https://itunes.apple.com/lookup",
            params: { id: String(appleAppId), country },
            connectTimeout: 10000, readTimeout: 10000,
          });
          if (response.status !== 200) throw Error("App Store unavailable");
          const version = appStoreVersion(typeof response.data === "string" ? JSON.parse(response.data) : response.data);
          available = compareStoreVersions(version, info.version) > 0;
          result.textContent = available ? `Version ${version} is available on the App Store.` : "You’re up to date.";
        } else {
          const status = await nativeCue.checkPlayUpdate();
          available = status.available && Number.isSafeInteger(status.versionCode) && Number(status.versionCode) > Number(info.build);
          result.textContent = available ? `A newer build (${status.versionCode}) is available on Google Play.` : "You’re up to date.";
        }
      }
    } catch {
      result.textContent = "Could not check for updates. Please try again.";
    } finally {
      busy = false;
      controls();
    }
  }

  async function install() {
    if (busy || !available) return;
    busy = installing = true;
    controls();
    try {
      if (desktop && update) {
        let received = 0, total = 0;
        result.textContent = "Downloading signed update…";
        await update.downloadAndInstall(event => {
          if (event.event === "Started") total = event.data.contentLength ?? 0;
          if (event.event === "Progress") {
            received += event.data.chunkLength;
            if (total) result.textContent = `Downloading signed update… ${Math.min(100, Math.floor(received * 100 / total))}%`;
          }
          if (event.event === "Finished") result.textContent = "Verifying and installing update…";
        });
        await relaunch();
      } else if (mobile) {
        await nativeCue.openAppStore();
      }
    } catch {
      result.textContent = desktop ? "Could not install the update. Check for updates and try again." : "Could not open the app store.";
    } finally {
      busy = installing = false;
      controls();
    }
  }

  checkButton.onclick = () => void refresh();
  installButton.onclick = () => void install();
  closeButton.onclick = () => dialog.close();
  dialog.addEventListener("cancel", event => { if (installing) event.preventDefault(); });
  document.addEventListener("click", event => {
    const trigger = (event.target as Element).closest<HTMLElement>("[data-app-updates]");
    if (!trigger) return;
    if (trigger.closest("#account-menu")) document.querySelector<HTMLElement>("#account-menu")?.hidePopover();
    if (!dialog.open) dialog.showModal();
    if (!busy && !available) void refresh();
  });
  // Let presenters dismiss the recommendation without interrupting cue delivery.
  dialog.addEventListener("close", () => { if (notice) notice.hidden = true; });
  if (mobile) void refresh();
}
