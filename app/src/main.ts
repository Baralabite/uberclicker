import { mountPointer } from "./pointer";
import { capabilities, pageFor, type Page } from "./capabilities";
import { desktop } from "./native";
import { mountDevices } from "./devices";
import { mountAccount } from "./account";
import { mountLan } from "./lan";
import { mountSender } from "./sender";
import { mountIntegrations } from "./integrations";
import { listenForControl, localControls } from "./local-control";
import { openStartupSettings } from "./receiver";
import { mountAppUpdates } from "./updates";
import "./style.css";

const appName = desktop ? "Clikka Desktop" : "Clikka";

const screens: Record<Page, { label: string; className: string; mount: (root: HTMLDivElement) => void }> = {
  account: { label: "Cloud", className: "", mount: mountAccount },
  pointer: { label: "Pointer", className: "", mount: mountPointer },
  lan: { label: "LAN", className: "", mount: mountLan },
  devices: { label: "Devices", className: "device-setup", mount: mountDevices },
  integrations: { label: "Integrations", className: "", mount: mountIntegrations },
  send: { label: "Cue", className: "", mount: mountSender },
};

function appChrome() {
  const pro = desktop ? `<span class="cloud-pro"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 3Q9 10 16 11Q9 12 8 19Q7 12 0 11Q7 10 8 3M16 0Q16.5 3.5 20 4Q16.5 4.5 16 8Q15.5 4.5 12 4Q15.5 3.5 16 0"/></svg>Pro</span>` : "";
  return `<div class="app-chrome"><header><a class="brand" href="#${capabilities.home}"><svg class="brand-logo" viewBox="0 0 256 256" aria-hidden="true"><rect width="256" height="256" rx="52" fill="#2c50c8"/><path d="M112 68 44 128l68 60zm32 0v120l68-60z" fill="#fff"/></svg><span>${appName}</span></a><button id="account-avatar" class="account-avatar" type="button" popovertarget="account-menu" aria-label="Account menu">U</button><div id="account-menu" class="account-popover" popover></div></header>
  <nav class="app-nav" aria-label="${appName}">${capabilities.pages.map(page => `<a href="#${page}">${screens[page].label}${page === "account" ? pro : ""}</a>`).join("")}</nav></div>
  <dialog id="profile-dialog" class="account-dialog" aria-labelledby="profile-title"></dialog><dialog id="settings-dialog" class="account-dialog" aria-labelledby="settings-title"></dialog>`;
}

function mountApp() {
  document.title = appName;
  const root = document.querySelector<HTMLDivElement>("#app")!;
  document.body.classList.toggle("desktop-layout", capabilities.configureDevices);
  const hasNavigation = capabilities.pages.length > 1;
  root.innerHTML = `${hasNavigation ? appChrome() : ""}
  ${capabilities.pages.map(page => `<div id="page-${page}" class="${screens[page].className}" hidden></div>`).join("")}`;
  for (const page of capabilities.pages) screens[page].mount(root.querySelector<HTMLDivElement>(`#page-${page}`)!);

  function navigate() {
    const page = pageFor(location.hash, capabilities);
    const invite = location.hash.startsWith("#send?") ? new URLSearchParams(location.hash.split("?")[1] ?? "").get("invite") : null;
    const deviceMode = /^#(flash|install)$/.test(location.hash) ? "flash" : location.hash === "#configure" ? "configure" : undefined;
    if (location.hash && location.hash !== `#${page}`) history.replaceState(null, "", `#${page}`);
    for (const name of capabilities.pages) {
      root.querySelector<HTMLElement>(`#page-${name}`)!.hidden = name !== page;
      if (!hasNavigation) continue;
      const link = root.querySelector<HTMLAnchorElement>(`.app-nav a[href="#${name}"]`)!;
      if (name === page) { link.setAttribute("aria-current", "page"); link.scrollIntoView({ block: "nearest", inline: "nearest" }); }
      else link.removeAttribute("aria-current");
    }
    document.body.classList.toggle("sender-mode", page === "send");
    window.scrollTo(0, 0);
    window.dispatchEvent(new CustomEvent("clikka:navigate", { detail: { invite, deviceMode } }));
  }
  if (desktop) {
    localControls({
      navigate({ page }) {
        if (document.querySelector("dialog[open]")) throw Error("Close the open dialog first.");
        if (page === "settings") openStartupSettings(root.querySelector<HTMLDialogElement>("#settings-dialog")!);
        else location.hash = String(page);
      },
    });
    void listenForControl().catch(() => console.error("Clikka Desktop UI control unavailable"));
  }
  window.addEventListener("hashchange", navigate);
  navigate();
  mountAppUpdates();

}
mountApp();
