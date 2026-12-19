import { localControls } from "./local-control";
import { mountChannelOutput, openStartupSettings } from "./receiver";
import { capabilities } from "./capabilities";
import "./account.css";
import { desktop, nativeInvoke } from "./native";

type LinkedClicker = { id: string; transmitterId?: string; name: string; channels: string[]; paused?: boolean; last_seen?: number; reusable_pairing?: number; batteryPercent?: number | null };
type Account = { devices?: LinkedClicker[]; user: { name: string; email: string }; pro: boolean; billing: { channelLimit: number; hasCustomer: boolean; status: string; until: number; trialUsed: boolean; trialUntil?: number }; rooms: { id: string; name: string; created_at: number; revoked: number; pro_until: number }[] };
type Config = { email: boolean; billing: boolean };
type ChannelActivity = { enabled: boolean; status: { connected: boolean; received: number; relayRttMs: number | null; lastCue: { button: string; receivedAt: number; transmitterId?: string; transmitterName?: string } | null } };
const escape = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
function batteryIndicator(percent?: number | null): string {
  if (typeof percent !== "number" || !Number.isInteger(percent) || percent < 0 || percent > 100) return "";
  const label = `Last reported battery: ${percent}%`;
  return `<span class="clicker-battery${percent <= 20 ? " low" : ""}" role="img" aria-label="${label}"><svg viewBox="0 0 25 14" aria-hidden="true"><rect x="1" y="1.5" width="21" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="23" y="5" width="2" height="4" rx=".5" fill="currentColor"/><rect x="3" y="3.5" width="${17 * percent / 100}" height="7" rx=".5" fill="currentColor"/></svg></span>`;
}
export async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T> {
  if (desktop) {
    try { return await nativeInvoke<T>("account_request", { path, body: body ?? null }); }
    catch (error) { throw error instanceof Error ? error : Error(String(error)); }
  }
  const response = await fetch(path, { method: body === undefined ? "GET" : "POST", credentials: "same-origin", headers: body === undefined ? {} : { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || data.error || "Request failed. Please try again.");
  return data as T;
}
export const externalAccount = !capabilities.accountInApp || (!desktop && !["localhost", "127.0.0.1"].includes(location.hostname));
export function mountAccount(root: HTMLDivElement) {
  let config: Config = { email: false, billing: false };
  let current: Account | null = null;
  let signinEmail = "";
  let billingPending = false;
  const external = externalAccount;
  async function openExternal(url: string) {
    try { await nativeInvoke("account_open_external", { url }); }
    catch (error) { throw error instanceof Error ? error : Error(String(error)); }
  }
  let disposeOutput: (() => void) | undefined;
  let channelCodes: { tx: string } | null = null;
  function message(text: string) { (root.querySelector<HTMLElement>("dialog[open] .account-message") ?? root.querySelector<HTMLElement>("[role=status]"))!.textContent = text; }
  let running = false;
  async function run(action: () => Promise<void>) {
    if (running) return;
    running = true;
    // The output editor manages its own disabled state. Disabled fields are omitted from FormData.
    const output = root.querySelector<HTMLElement>("dialog[open] #channel-output");
    const buttons = [...root.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, dialog[open] input")].filter(b => !output?.contains(b));
    const disabled = buttons.map(b => b.disabled);
    for (const button of buttons) button.disabled = true;
    message("");
    try {
      const pending = action(); // Let validation focus any invalid mapping before locking the editor.
      if (output) output.inert = true;
      await pending;
    } catch (error) { message(error instanceof Error ? error.message : "Something went wrong. Try again."); }
    finally {
      if (output) output.inert = false;
      running = false;
      buttons.forEach((button, i) => { button.disabled = disabled[i]; });
    }
  }
  const on = (id: string, action: () => Promise<void>) => root.querySelector<HTMLButtonElement>(`#${id}`)?.addEventListener("click", () => void run(action));
  async function refresh(shouldApply: () => boolean = () => true) {
    const previousUser = current?.user.email;
    let next: Account | null;
    try { next = await api<Account>("/api/account"); }
    catch (e) {
      const session = await api<{ user?: unknown } | null>("/api/auth/get-session");
      if (session?.user) throw e;
      next = null;
    }
    if (!shouldApply()) return;
    current = next;
    if (current?.user.email !== previousUser) channelCodes = null;
    render();
  }
  function render() {
    disposeOutput?.(); disposeOutput = undefined;
    renderAccountMenu();
    window.dispatchEvent(new CustomEvent("clikka:account", { detail: !!current }));
    if (external) {
      root.innerHTML = `<main class="account-page"><h1>Account</h1><p>Manage Cloud Channels and billing in Clikka Companion.</p><a class="account-link" href="https://clikka.org/#downloads" target="_blank" rel="noopener">Get Clikka Companion</a><p>USB configuration is free and works without an account.</p></main>`; return;
    }
    root.innerHTML = `<main class="account-page${current ? "" : " account-signin"}"><p role="status" aria-live="polite" class="account-message"></p>${current ? dashboard(current) : login()}</main>`;
    if (current) {
      const linkForm = root.querySelector<HTMLFormElement>("#link-clicker")!;
      const addClicker = root.querySelector<HTMLButtonElement>("#add-clicker")!;
      const pairingPanel = root.querySelector<HTMLElement>("#clicker-pairing")!;
      addClicker.onclick = () => {
        pairingPanel.hidden = !pairingPanel.hidden;
        addClicker.setAttribute("aria-expanded", String(!pairingPanel.hidden));
        if (!pairingPanel.hidden) linkForm.querySelector<HTMLInputElement>("input")!.focus();
      };
      root.querySelector<HTMLButtonElement>("#cancel-link")!.onclick = () => {
        pairingPanel.hidden = true; linkForm.reset();
        addClicker.setAttribute("aria-expanded", "false"); addClicker.focus();
      };
      linkForm.onsubmit = e => { e.preventDefault(); void run(async () => { await api("/api/clickers/link", { code: new FormData(linkForm).get("code") }); await refresh(); message("Clicker linked. Tap it to choose its channels."); }); };
      for (const row of root.querySelectorAll<HTMLTableRowElement>("[data-clicker]")) row.onclick = () => {
        const clicker = current!.devices!.find(d => d.id === row.dataset.clicker)!;
        const dialog = root.querySelector<HTMLDialogElement>("#clicker-dialog")!;
        const channels = current!.rooms.filter(c => !c.revoked);
        dialog.innerHTML = `<div class="section-heading"><h2 id="clicker-dialog-title">${escape(clicker.name)}</h2><button type="button" id="close-clicker" class="text">Close</button></div><p class="remote-device-id">Device ID ${escape(clicker.transmitterId || clicker.id)}</p><p role="status" aria-live="polite" class="account-message"></p><form id="clicker-settings"><fieldset class="channel-choices"><legend>Send Cues</legend>${channels.length ? channels.map(c => `<label><input type="checkbox" name="channel" value="${c.id}" ${c.pro_until > Date.now() ? "" : "disabled"} ${clicker.channels.includes(c.id) ? "checked" : ""}><span>${escape(c.name)}${c.pro_until > Date.now() ? "" : '<small>Outside channel limit</small>'}</span></label>`).join("") : '<p>No channels yet. Close this dialog and choose Add Channel.</p>'}</fieldset><div class="clicker-dialog-actions"><button type="submit">Save</button><button type="button" class="text" id="unlink-clicker">Unlink</button></div></form>
          <section id="unlink-confirmation" hidden>
            <p>${clicker.reusable_pairing ? "Unlink this clicker from your account? It will stop sending cues to your channels. You can link it again with its current pairing ID." : "Unlink this clicker? It will stop sending cloud clicks. To link it again, reset its account connection."}</p>
            <div class="clicker-dialog-actions"><button type="button" id="cancel-unlink">Cancel</button><button type="button" id="confirm-unlink" class="text">Unlink clicker</button></div>
          </section>`;
        dialog.showModal();
        root.querySelector<HTMLButtonElement>("#close-clicker")!.onclick = () => dialog.close();
        const form = dialog.querySelector<HTMLFormElement>("form")!;
        form.onsubmit = e => {
          e.preventDefault();
          const channels = [...form.querySelectorAll<HTMLInputElement>('input[name="channel"]:checked')].map(input => input.value);
          void run(async () => {
            await api("/api/clickers/routes", { routes: [{ id: clicker.id, channels }] });
            dialog.close(); await refresh(); message("Channels saved.");
            root.querySelector<HTMLButtonElement>(`[data-clicker="${clicker.id}"] button`)?.focus();
          });
        };
        const confirmation = dialog.querySelector<HTMLElement>("#unlink-confirmation")!;
        const unlink = dialog.querySelector<HTMLButtonElement>("#unlink-clicker")!;
        const cancel = dialog.querySelector<HTMLButtonElement>("#cancel-unlink")!;
        function showConfirmation(show: boolean) {
          form.hidden = show;
          confirmation.hidden = !show;
          message("");
          (show ? cancel : unlink).focus();
        }
        unlink.onclick = () => showConfirmation(true);
        cancel.onclick = () => showConfirmation(false);
        on("confirm-unlink", async () => {
          await api(`/api/clickers/${clicker.id}/unlink`, {});
          dialog.close();
          await refresh();
          message("Clicker unlinked.");
          root.querySelector<HTMLButtonElement>("#add-clicker")!.focus();
        });
      };
      for (const button of root.querySelectorAll<HTMLButtonElement>(".clicker-pause-toggle")) {
        const clicker = current.devices!.find(d => d.id === button.closest<HTMLTableRowElement>("[data-clicker]")!.dataset.clicker)!;
        function updateButton() {
          const action = clicker.paused ? "Resume" : "Pause";
          button.textContent = action;
          button.dataset.paused = String(!!clicker.paused);
          button.setAttribute("aria-label", `${action} cues from ${clicker.name}`);
        }
        updateButton();
        button.onclick = event => {
          event.stopPropagation();
          void run(async () => {
            const paused = !clicker.paused;
            await api(`/api/clickers/${clicker.id}/pause`, { paused });
            clicker.paused = paused;
            updateButton();
          });
        };
      }
      on("account-plan", subscribe);
      on("buy-channel", subscribe);
      on("trial-plan", subscribe);
      on("add-channel", async () => { root.querySelector<HTMLDialogElement>("#channel-create-dialog")!.showModal(); });
      root.querySelector<HTMLButtonElement>("#close-create-channel")!.onclick = () => root.querySelector<HTMLDialogElement>("#channel-create-dialog")!.close();
      for (const row of root.querySelectorAll<HTMLTableRowElement>("[data-channel]:not(.channel-inactive)")) {
        const channel = current.rooms.find(c => c.id === row.dataset.channel)!;
        const saveRowName = bindChannelTitle(row, channel);
        row.onclick = async () => {
          if (await saveRowName()) openChannel(row, channel);
        };
      }
      for (const button of root.querySelectorAll<HTMLButtonElement>(".channel-output-toggle")) button.onclick = event => {
        event.stopPropagation();
        const room = button.closest<HTMLTableRowElement>("[data-channel]")!.dataset.channel!;
        const enabled = button.getAttribute("aria-pressed") !== "true";
        void run(async () => {
          try { await nativeInvoke("channel_enable", { room, enabled }); }
          finally { await refreshChannelActivity(); }
        });
      };
      void refreshChannelActivity();
      const roomForm = root.querySelector<HTMLFormElement>("#new-room");
      if (roomForm) roomForm.onsubmit = e => { e.preventDefault(); const name = new FormData(roomForm).get("room-name"); void run(async () => {
        if (channelCodes) { message("Save the displayed codes and choose Done before creating another channel."); return; }
        const credentials = await api<{ v: number; room: string; txToken: string; clientToken: string }>("/v1/rooms", { name });
        channelCodes = { tx: JSON.stringify({ v: 1, room: credentials.room, token: credentials.txToken }) };
        root.querySelector<HTMLDialogElement>("#channel-create-dialog")!.close();
        await refresh();
        root.querySelector<HTMLElement>("#room-codes")!.scrollIntoView({ block: "nearest", behavior: "auto" });
      }); };
      for (const button of root.querySelectorAll<HTMLButtonElement>("[data-copy]")) button.onclick = () => void run(async () => {
        const field = root.querySelector<HTMLTextAreaElement>(`#${button.dataset.copy}`)!;
        try { await navigator.clipboard.writeText(field.value); message("Code copied."); }
        catch { field.select(); message("Select and copy the code below."); }
      });
      on("hide-codes", async () => { channelCodes = null; for (const field of root.querySelectorAll<HTMLTextAreaElement>("#room-codes textarea")) field.value = ""; root.querySelector<HTMLElement>("#room-codes")!.hidden = true; });
    } else {
      const form = root.querySelector<HTMLFormElement>("#auth-form")!;
      form.onsubmit = e => {
        e.preventDefault();
        const values = new FormData(form);
        const email = String(values.get("email") ?? "");
        const otp = String(values.get("otp") ?? "").trim();
        void run(async () => {
          if (desktop) {
            if (signinEmail) {
              await api("/api/auth/sign-in/email-otp", { email: signinEmail, otp });
              signinEmail = "";
              await refresh();
            } else {
              await api("/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
              signinEmail = email;
              render();
              root.querySelector<HTMLInputElement>("#signin-code")!.focus();
            }
          } else {
            await api("/api/auth/sign-in/magic-link", { email, callbackURL: "/#account", errorCallbackURL: "/#account" });
            message("Check your inbox for a sign-in link. It expires in 10 minutes.");
          }
        });
      };
      on("signin-change-email", async () => { signinEmail = ""; render(); root.querySelector<HTMLInputElement>("#signin-email")!.focus(); });
      on("signin-resend", async () => {
        await api("/api/auth/email-otp/send-verification-otp", { email: signinEmail, type: "sign-in" });
        message("New code sent. Use the latest email; the code expires in 10 minutes.");
      });
    }
  }
  function channelTitle(name: string, inDialog: boolean) {
    return `<div class="channel-title">
      ${inDialog ? `<h2 id="channel-dialog-title">${escape(name)}</h2>` : `<button type="button" class="channel-name">${escape(name)}</button>`}
      <button type="button" class="rename-channel" aria-label="Rename ${escape(name)}" title="Rename channel">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l4 4M3 21l5-1L21 7a2.83 2.83 0 0 0-4-4L4 16z"/></svg>
      </button>
      <span class="rename-error" role="alert"></span>
    </div>`;
  }
  function bindChannelTitle(row: HTMLTableRowElement, channel: Account["rooms"][number], dialog?: HTMLDialogElement) {
    const title = (dialog ?? row).querySelector<HTMLElement>(".channel-title")!;
    const pencil = title.querySelector<HTMLButtonElement>(".rename-channel")!;
    const errorText = title.querySelector<HTMLElement>(".rename-error")!;
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Channel name");
    field.maxLength = 80;
    let pending: Promise<boolean> | undefined;

    function finish() {
      const focused = document.activeElement === field;
      field.onblur = null;
      field.remove();
      errorText.textContent = "";
      if (focused) pencil.focus();
    }
    async function saveName(): Promise<boolean> {
      if (pending) return pending;
      if (!field.isConnected) return true;
      const name = field.value.trim();
      if (!name) {
        errorText.textContent = "Enter a channel name.";
        return false;
      }
      if (name === channel.name) { finish(); return true; }
      field.readOnly = true;
      pending = api(`/api/rooms/${channel.id}/rename`, { name }).then(() => {
        channel.name = name;
        for (const target of dialog ? [row, dialog] : [row]) {
          target.querySelector<HTMLElement>(".channel-name, #channel-dialog-title")!.textContent = name;
          target.querySelector(".rename-channel")!.setAttribute("aria-label", `Rename ${name}`);
        }
        for (const clickerRow of root.querySelectorAll<HTMLTableRowElement>("[data-clicker]")) {
          const device = current!.devices!.find(d => d.id === clickerRow.dataset.clicker)!;
          clickerRow.cells[1].textContent = device.channels.map(id => current!.rooms.find(r => r.id === id)?.name ?? "Unknown channel").join(", ") || "None";
        }
        finish();
        return true;
      }).catch(error => {
        errorText.textContent = error instanceof Error ? error.message : String(error);
        return false;
      }).finally(() => { field.readOnly = false; pending = undefined; });
      return pending;
    }
    field.onclick = e => e.stopPropagation();
    field.oninput = () => { errorText.textContent = ""; };
    field.onkeydown = e => {
      if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
      e.preventDefault();
      if (pending) return;
      if (e.key === "Escape") finish();
      else void saveName();
    };
    pencil.onclick = event => {
      event.stopPropagation();
      field.value = channel.name;
      field.onblur = () => void saveName();
      errorText.before(field);
      field.focus();
      field.select();
    };
    return saveName;
  }
  function openChannel(row: HTMLTableRowElement, channel: Account["rooms"][number]) {
    const dialog = root.querySelector<HTMLDialogElement>("#channel-dialog")!;
    dialog.innerHTML = `<div class="section-heading">${channelTitle(channel.name, true)}<button type="button" class="text" id="close-channel" autofocus>Close</button></div>
      <div class="channel-dialog-content">
        <p class="account-message" role="status" aria-live="polite"></p>
        ${desktop ? '<div id="channel-output" class="cloud-receiver"></div>' : '<p class="hint">Open this channel in Clikka Companion to configure cue outputs on your computer.</p>'}
        <div id="channel-settings" class="clicker-dialog-actions"><button type="button" class="text" id="revoke-channel">Revoke</button></div>
      </div>`;
    const saveName = bindChannelTitle(row, channel, dialog);
    dialog.classList.toggle("channel-output-dialog", desktop);
    dialog.showModal();
    disposeOutput?.();
    const output = desktop ? mountChannelOutput(dialog.querySelector<HTMLDivElement>("#channel-output")!, channel.id) : undefined;
    disposeOutput = output?.dispose;
    dialog.onclose = () => { disposeOutput?.(); disposeOutput = undefined; };
    const close = dialog.querySelector<HTMLButtonElement>("#close-channel")!;
    async function closeChannel() {
      if (close.disabled) return;
      close.disabled = true;
      try {
        if (output && !(await output.saveIfDirty())) return;
        if (!(await saveName())) return;
        dialog.close();
      } catch (error) {
        message(error instanceof Error ? error.message : String(error));
      } finally { close.disabled = false; }
    }
    close.onclick = () => void closeChannel();
    dialog.oncancel = e => { e.preventDefault(); void closeChannel(); };
    root.querySelector<HTMLButtonElement>("#revoke-channel")!.onclick = () => {
      if (!confirm("Revoke this channel? Connected devices will disconnect immediately. This cannot be undone.")) return;
      void run(async () => { await api(`/api/rooms/${channel.id}/revoke`, {}); if (desktop) await nativeInvoke("channel_enable", { room: channel.id, enabled: false }); dialog.close(); await refresh(); message("Channel revoked."); });
    };
  }
  function renderAccountMenu() {
    const avatar = document.querySelector<HTMLButtonElement>("#account-avatar")!;
    const menu = document.querySelector<HTMLElement>("#account-menu")!;
    avatar.textContent = Array.from(current?.user.name.trim() ?? "")[0]?.toLocaleUpperCase() || "U";
    menu.innerHTML = current ? `<p class="account-menu-name">${escape(current.user.name)}</p><button type="button" id="edit-display-name">Edit display name</button><button type="button" id="open-billing" ${current.billing.hasCustomer && config.billing ? "" : "disabled"}>Billing</button><button type="button" id="account-signout">Sign out</button><p role="status" aria-live="polite" class="hint"></p>` : `<a href="${external ? "https://clikka.org/#downloads" : "#account"}" ${external ? 'target="_blank" rel="noopener"' : ""}>${external ? "Get Clikka Companion" : "Sign in"}</a>`;
    menu.onbeforetoggle = () => { const bounds = avatar.getBoundingClientRect(); menu.style.top = `${bounds.bottom + 8}px`; menu.style.right = `${Math.max(16, innerWidth - bounds.right)}px`; };
    menu.querySelector("a")?.addEventListener("click", () => menu.hidePopover());
    if (desktop) {
      menu.insertAdjacentHTML("beforeend", '<button type="button" id="open-settings">Settings</button><button type="button" data-app-updates>Check for updates</button>');
      menu.querySelector<HTMLButtonElement>("#open-settings")!.onclick = () => {
        menu.hidePopover();
        openStartupSettings(document.querySelector<HTMLDialogElement>("#settings-dialog")!);
      };
    }
    if (!current) return;
    menu.querySelector<HTMLButtonElement>("#edit-display-name")!.onclick = () => {
      menu.hidePopover();
      const dialog = document.querySelector<HTMLDialogElement>("#profile-dialog")!;
      dialog.innerHTML = `<form><div class="section-heading"><h2 id="profile-title">Display name</h2><button type="button" class="text" id="close-profile">Close</button></div><label>Your name<input name="name" value="${escape(current!.user.name)}" maxlength="80" required autocomplete="name" autofocus></label><p role="status" aria-live="polite" class="account-message"></p><button type="submit">Save</button></form>`;
      dialog.showModal();
      dialog.querySelector<HTMLButtonElement>("#close-profile")!.onclick = () => dialog.close();
      const form = dialog.querySelector<HTMLFormElement>("form")!;
      form.onsubmit = e => {
        e.preventDefault(); const name = String(new FormData(form).get("name"));
        const button = form.querySelector<HTMLButtonElement>('[type="submit"]')!; button.disabled = true;
        void (async () => { try { await api("/api/auth/update-user", { name }); await refresh(); dialog.close(); avatar.focus(); } catch (e) { dialog.querySelector<HTMLElement>("[role=status]")!.textContent = e instanceof Error ? e.message : "Could not save your name."; } finally { button.disabled = false; } })();
      };
    };
    const signout = menu.querySelector<HTMLButtonElement>("#account-signout")!;
    signout.onclick = () => { signout.disabled = true; void (async () => { try { if (desktop) await nativeInvoke("pause_channels"); await api("/api/auth/sign-out", {}); menu.hidePopover(); current = null; channelCodes = null; render(); } catch (e) { menu.querySelector<HTMLElement>("[role=status]")!.textContent = e instanceof Error ? e.message : "Could not sign out."; } finally { signout.disabled = false; } })(); };
    const billing = menu.querySelector<HTMLButtonElement>("#open-billing")!;
    billing.onclick = () => {
      if (desktop) {
        billing.disabled = true;
        void (async () => {
          try { const result = await api<{ url: string }>("/api/billing/portal", { desktop: true }); await openExternal(result.url); billingPending = true; menu.hidePopover(); }
          catch (error) { menu.querySelector<HTMLElement>("[role=status]")!.textContent = error instanceof Error ? error.message : "Could not open billing."; }
          finally { billing.disabled = false; }
        })();
        return;
      }
      const popup = window.open("about:blank", "_blank");
      if (!popup) { menu.querySelector<HTMLElement>("[role=status]")!.textContent = "Allow pop-ups to open Stripe billing."; return; }
      popup.opener = null; billing.disabled = true;
      void (async () => { try { const result = await api<{ url: string }>("/api/billing/portal", {}); popup.location.replace(result.url); menu.hidePopover(); } catch (e) { popup.close(); menu.querySelector<HTMLElement>("[role=status]")!.textContent = e instanceof Error ? e.message : "Could not open billing."; } finally { billing.disabled = false; } })();
    };
  }
  async function subscribe() {
    const result = await api<{ url: string }>("/api/billing/checkout", { interval: "year", desktop });
    if (desktop) {
      await openExternal(result.url);
      billingPending = true;
      root.querySelector<HTMLDialogElement>("#channel-create-dialog")?.close();
      message("Stripe opened in your browser. Return here to refresh your channel allowance.");
    } else location.assign(result.url);
  }
  function login() {
    if (desktop && signinEmail) return `<div class="signin-code"><h1>Check your email</h1><p>Enter the six-digit code sent to ${escape(signinEmail)}. It expires in 10 minutes.</p><form id="auth-form" class="login-panel"><label for="signin-code" class="sr-only">Sign-in code</label><input id="signin-code" name="otp" placeholder="Six-digit code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><button type="submit" aria-label="Sign in"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></button></form><div class="signin-actions"><button type="button" id="signin-resend">Resend code</button><button type="button" id="signin-change-email">Change email</button></div></div>`;
    return `<form id="auth-form" class="login-panel"><label for="signin-email" class="sr-only">Email address</label><input id="signin-email" name="email" type="email" placeholder="Email address" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254" required><button type="submit" aria-label="${desktop ? "Email me a sign-in code" : "Email me a sign-in link"}" ${config.email ? "" : "disabled"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></button></form>`;
  }
  function seen(at?: number) {
    if (!at) return "Not yet";
    const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000));
    return minutes < 1 ? "Just now" : minutes < 60 ? `${minutes}m ago` : minutes < 1440 ? `${Math.floor(minutes / 60)}h ago` : new Date(at).toLocaleDateString();
  }
  let activityPending = false;
  async function refreshChannelActivity() {
    if (!desktop || !current || activityPending || root.hidden) return;
    const account = current;
    activityPending = true;
    try {
      const activity = await nativeInvoke<Record<string, ChannelActivity>>("channel_activity");
      if (current !== account) return;
      for (const row of root.querySelectorAll<HTMLTableRowElement>("[data-channel]")) {
        const state = activity[row.dataset.channel!];
        const total = row.querySelector<HTMLElement>(".total-cues")!;
        const button = row.querySelector<HTMLButtonElement>(".channel-output-toggle");
        const live = !!state?.enabled;
        total.textContent = (state?.status.received ?? 0).toLocaleString();
        const latency = row.querySelector<HTMLElement>(".channel-latency")!;
        const roundTrip = state?.status.connected ? state.status.relayRttMs : null;
        latency.textContent = roundTrip == null ? "—" : `${roundTrip} ms`;
        if (button) {
          button.textContent = live ? "Disable" : "Enable";
          button.setAttribute("aria-pressed", String(live));
          const name = row.querySelector(".channel-name")!.textContent;
          button.setAttribute("aria-label", `${live ? "Disable" : "Enable"} output for ${name}`);
          if (!running) button.disabled = false;
        }
        const cell = row.querySelector<HTMLElement>(".last-cue")!;
        const cue = state?.status.lastCue;
        cell.innerHTML = cue ? `${cue.button === "previous" ? "Previous" : "Next"} <small><time datetime="${new Date(cue.receivedAt).toISOString()}" title="${escape(new Date(cue.receivedAt).toLocaleString())}">${escape(seen(cue.receivedAt))}</time></small>${cue.transmitterId ? `<small>${escape(cue.transmitterName || "Unknown name")} (${escape(cue.transmitterId)})</small>` : ""}` : "Not yet";
      }
    } catch { /* Keep the last known activity if the native listener is unavailable. */ }
    finally { activityPending = false; }
  }
  function dashboard(a: Account) {
    const devices = [...(a.devices ?? [])].sort((a, b) => (b.last_seen ?? 0) - (a.last_seen ?? 0));
    const channels = a.rooms.filter(r => !r.revoked);
    const limit = a.billing.channelLimit;
    const full = channels.length >= limit;
    const trialUntil = a.billing.trialUntil ?? 0;
    const now = Date.now();
    const trialActive = trialUntil > now;
    const trialDays = Math.ceil((trialUntil - now) / 86400000);
    const trialDescription = trialActive
      ? `<strong>Free trial · ${trialDays} ${trialDays === 1 ? "day" : "days"} left</strong><br>Includes one channel until <time datetime="${new Date(trialUntil).toISOString()}">${escape(new Date(trialUntil).toLocaleDateString())}</time>.`
      : "<strong>Your 30-day trial has ended.</strong><br>Purchase channels to continue cloud control.";
    return `<section class="clickers-section" aria-labelledby="clickers-title"><div class="section-heading"><h1 id="clickers-title">Cue Remote</h1><button type="button" id="add-clicker" aria-expanded="false" aria-controls="clicker-pairing">Pair</button></div>
    <table class="clickers-table"><caption class="sr-only">Cue Remote devices linked to your account</caption><thead><tr><th scope="col">Clicker</th><th scope="col">Channels</th><th scope="col" aria-sort="descending">Last seen</th><th scope="col">Cues</th></tr></thead><tbody>${devices.length ? devices.map(d => `<tr data-clicker="${d.id}"><th scope="row"><div class="clicker-name-row"><button type="button" class="clicker-name">${escape(d.name)}</button>${batteryIndicator(d.batteryPercent)}</div><small class="remote-device-id">${escape(d.transmitterId || d.id)}</small></th><td>${d.channels.map(id => escape(a.rooms.find(r => r.id === id)?.name ?? "Unknown channel")).join(", ") || "None"}</td><td>${d.last_seen ? `<time datetime="${new Date(d.last_seen).toISOString()}" title="${escape(new Date(d.last_seen).toLocaleString())}">${escape(seen(d.last_seen))}</time>` : "Not yet"}</td><td><button type="button" class="secondary clicker-pause-toggle"></button></td></tr>`).join("") : '<tr><td colspan="4">No clickers linked. Choose Pair to link your first clicker.</td></tr>'}</tbody></table>
    <div id="clicker-pairing" hidden><h3>Pair a clicker</h3><p>Enter the pairing code displayed on your M5, phone or computer remote.</p><ul class="pairing-help"><li><strong>M5:</strong> connect to Wi-Fi and enable Cloud actions. The code appears on its screen.</li><li><strong>Phone or computer:</strong> open Cue and tap the pairing code.</li></ul><form id="link-clicker"><label>Pairing code<input name="code" placeholder="ABCD EFGH" autocomplete="one-time-code" spellcheck="false" autocapitalize="characters" maxlength="12" aria-describedby="pairing-hint" required></label><p id="pairing-hint" class="hint">Hardware codes expire after 10 minutes. App pairing IDs can be reused until rolled. Tap the linked clicker to choose its channels.</p><div class="pairing-actions"><button type="submit">Pair clicker</button><button type="button" class="secondary" id="cancel-link">Cancel</button></div></form></div></section>
    <dialog id="clicker-dialog" aria-labelledby="clicker-dialog-title"></dialog>
    <section class="channels-section" aria-labelledby="channels-title"><div class="section-heading"><h2 id="channels-title">Channels <span class="channel-quantity">(${channels.length} of ${limit})</span></h2><button type="button" id="add-channel">Add Channel</button></div>
    ${trialUntil ? `<div class="trial-notice"><p>${trialDescription}</p><button type="button" class="secondary" id="trial-plan" ${config.billing ? "" : "disabled"}>Buy Channels</button></div>` : ""}
    ${limit > 0 && channels.length > limit ? '<p class="hint">Your oldest channels stay active. Newer channels are paused until a slot opens.</p>' : ""}
    ${channels.length ? `<table class="channels-table"><caption class="sr-only">Your Cloud Channels</caption><thead><tr><th scope="col">Channel</th><th scope="col">Total Cues</th><th scope="col">Last Cue</th><th scope="col" title="Relay round-trip time">Latency</th>${desktop ? '<th scope="col">Output</th>' : ""}</tr></thead><tbody>${channels.map(r => r.pro_until <= Date.now() ? `<tr data-channel="${r.id}" class="channel-inactive"><th scope="row">${escape(r.name)}</th><td class="total-cues">0</td><td class="last-cue">Not yet</td><td class="channel-latency">—</td>${desktop ? "<td>—</td>" : ""}</tr>` : `<tr data-channel="${r.id}"><th scope="row">${channelTitle(r.name, false)}</th><td class="total-cues">0</td><td class="last-cue">Not yet</td><td class="channel-latency">—</td>${desktop ? '<td><button type="button" class="secondary channel-output-toggle" aria-pressed="false" disabled>Enable</button></td>' : ""}</tr>`).join("")}</tbody></table>` : `<div class="channels-empty"><p>${limit ? "Create a channel to start receiving cues." : "Buy a channel to start receiving cues."}</p>${limit || trialUntil ? "" : `<button type="button" class="secondary" id="buy-channel" ${config.billing ? "" : "disabled"}>Buy a Channel</button>`}</div>`}
    <dialog id="channel-create-dialog" class="account-dialog" aria-labelledby="channel-create-title"><div class="section-heading"><h2 id="channel-create-title">Add Channel</h2><button type="button" id="close-create-channel" class="text">Close</button></div><p role="status" class="account-message" aria-live="polite"></p>
    ${full ? `<p class="notice error">${trialActive ? "Your free trial includes one channel. Purchase channels to increase your allowance." : limit ? "You’ve reached your channel limit. Increase your channel quantity to add another channel." : "You don’t have any available channel slots. Choose a channel quantity to get started."}</p>` : `<form id="new-room"><label>Channel name<input name="room-name" placeholder="Main stage" maxlength="80" required autofocus></label><p class="hint">Uses one slot from your account’s channel allowance.</p><button type="submit">Create channel</button></form>`}
    <p class="hint">Paid channels cost $25 AUD per channel per year and renew automatically.${trialActive ? " Purchasing replaces your trial with your chosen channel quantity." : ""}</p>
    <button type="button" class="secondary" id="account-plan" ${config.billing ? "" : "disabled"}>Manage Channel Qty</button></dialog>
    <dialog id="channel-dialog" class="account-dialog" aria-labelledby="channel-dialog-title"></dialog>
    <div id="room-codes" class="room-codes" ${channelCodes ? "" : "hidden"}><h3>Channel created</h3><p>Open the channel in Clikka Companion to configure and enable output.</p><details><summary>Manual clicker connection</summary><p>For clickers that cannot display a pairing code. Save this private code now; it is shown only once.</p><label>Clicker code<textarea id="tx-code" readonly rows="2" spellcheck="false">${escape(channelCodes?.tx ?? "")}</textarea></label><button type="button" data-copy="tx-code" class="secondary">Copy clicker code</button></details><button id="hide-codes" class="text">Done</button></div>
    </section>`;
  }

  async function changeAccount(path: string, body: unknown) {
    if (running || root.querySelector("dialog[open]")) throw Error("Finish the current account edit first.");
    running = true;
    try {
      const data = await api(path, body);
      if (path === "/api/auth/sign-out") { current = null; channelCodes = null; render(); }
      else await refresh().catch(() => message("Account changed. Refresh Cloud to see the latest changes."));
      // Creation also returns publisher and listener credentials. Never send these to a tool.
      return path === "/v1/rooms" ? { room: data.room } : { ok: true };
    } finally { running = false; }
  }
  localControls({
    async list_cloud() {
      const data = await api<Account>("/api/account");
      return { rooms: data.rooms.filter(r => !r.revoked), devices: data.devices ?? [] };
    },
    create_channel: ({ name }) => changeAccount("/v1/rooms", { name }),
    rename_channel: ({ room, name }) => changeAccount(`/api/rooms/${room}/rename`, { name }),
    async revoke_channel({ room, confirm }) {
      if (confirm !== true) throw Error("Confirm channel revocation first.");
      await changeAccount(`/api/rooms/${room}/revoke`, {});
      await nativeInvoke("channel_enable", { room, enabled: false });
    },
    pair_clicker: ({ code }) => changeAccount("/api/clickers/link", { code }),
    route_clicker: ({ id, channels }) => changeAccount("/api/clickers/routes", { routes: [{ id, channels }] }),
    pause_clicker: ({ id, paused }) => changeAccount(`/api/clickers/${id}/pause`, { paused }),
    unlink_clicker: ({ id }) => changeAccount(`/api/clickers/${id}/unlink`, {}),
    set_profile_name: ({ name }) => changeAccount("/api/auth/update-user", { name }),
    async sign_out({ confirm }) {
      if (confirm !== true) throw Error("Confirm sign out first.");
      await nativeInvoke("pause_channels");
      await changeAccount("/api/auth/sign-out", {});
    },
  });
  let refreshing = false;
  async function refreshVisible() {
    const account = current;
    const safeToRefresh = () => !!account && current === account && !root.hidden && document.visibilityState === "visible" && !document.querySelector("dialog[open], [popover]:popover-open") && !!root.querySelector<HTMLElement>("#clicker-pairing")?.hidden && !channelCodes && !running && !root.querySelector("input:focus, .channel-title input");
    if (refreshing || !safeToRefresh()) return;
    refreshing = true;
    try {
      if (billingPending) { await api("/api/billing/sync", {}); billingPending = false; }
      await refresh(safeToRefresh);
    } catch { /* Keep the last usable table during a temporary outage. */ } finally { refreshing = false; }
  }
  window.addEventListener("focus", () => void refreshVisible());
  window.addEventListener("clikka:navigate", () => void refreshVisible());
  document.addEventListener("visibilitychange", () => void refreshVisible());
  setInterval(() => void refreshVisible(), 30000);
  setInterval(() => void refreshChannelActivity(), 1000);
  root.innerHTML = '<main class="account-page"><p role="status">Loading your account…</p></main>';
  if (external) { render(); return; }
  void (async () => {
    try {
      config = await api<Config>("/api/config");
      if (new URL(location.href).searchParams.get("checkout") === "success") {
        await api("/api/billing/sync", {}); history.replaceState({}, "", "/#account");
      }
      await refresh();
      if (new URL(location.href).searchParams.has("error")) message("That sign-in link could not be used. Request a new one.");
    } catch { render(); message("Sign-in is temporarily unavailable. Please reload to try again."); }
  })();
}
