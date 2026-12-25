import { desktop } from "./native";
import { mountChannelOutput } from "./receiver";
import "./account.css";

export type ChannelActivity = { enabled: boolean; status?: { connected: boolean; received: number; relayRttMs: number | null; lastCue: { button: string; receivedAt: number; transmitterId?: string; transmitterName?: string } | null } };
export const escape = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function seen(at?: number) {
  if (!at) return "Not yet";
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000));
  return minutes < 1 ? "Just now" : minutes < 60 ? `${minutes}m ago` : minutes < 1440 ? `${Math.floor(minutes / 60)}h ago` : new Date(at).toLocaleDateString();
}

function channelTitle(name: string, titleId?: string) {
  return `<div class="channel-title">
    ${titleId ? `<h2 id="${titleId}">${escape(name)}</h2>` : `<button type="button" class="channel-name">${escape(name)}</button>`}
    <button type="button" class="rename-channel" aria-label="Rename ${escape(name)}" title="Rename channel">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l4 4M3 21l5-1L21 7a2.83 2.83 0 0 0-4-4L4 16z"/></svg>
    </button>
    <span class="rename-error" role="alert"></span>
  </div>`;
}
export function bindChannelTitle(row: HTMLTableRowElement, rename: (name: string) => Promise<void>, dialog?: HTMLDialogElement) {
  const title = (dialog ?? row).querySelector<HTMLElement>(".channel-title")!;
  const label = title.querySelector<HTMLElement>(".channel-name, h2")!;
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
    if (name === label.textContent) { finish(); return true; }
    field.readOnly = true;
    pending = rename(name).then(() => {
      for (const target of dialog ? [row, dialog] : [row]) {
        target.querySelector<HTMLElement>(".channel-title .channel-name, .channel-title h2")!.textContent = name;
        target.querySelector(".rename-channel")!.setAttribute("aria-label", `Rename ${name}`);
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
    field.value = label.textContent!;
    field.onblur = () => void saveName();
    errorText.before(field);
    field.focus();
    field.select();
  };
  return saveName;
}

type ChannelRow = { id: string; name: string; inactive?: boolean };

export function channelTable(channels: ChannelRow[], mode: "Cloud" | "LAN") {
  const lan = mode === "LAN";
  return `<table class="channels-table"><caption class="sr-only">Your ${mode} Channels</caption>
    <thead><tr><th scope="col">Channel</th><th scope="col">Total Cues</th><th scope="col">Last Cue</th>
      ${lan ? '<th scope="col" title="Connected and assigned LAN remotes">Remotes</th>' : '<th scope="col" title="Relay round-trip time">Latency</th>'}
      ${desktop ? '<th scope="col">Output</th>' : ""}</tr></thead>
    <tbody>${channels.map(channel => `<tr data-channel="${escape(channel.id)}"${channel.inactive ? ' class="channel-inactive"' : ""}>
      <th scope="row">${channel.inactive ? escape(channel.name) : channelTitle(channel.name)}</th>
      <td class="total-cues">0</td><td class="last-cue">Not yet</td><td class="${lan ? "channel-remotes" : "channel-latency"}">—</td>
      ${desktop ? channel.inactive ? "<td>—</td>" : '<td><button type="button" class="secondary channel-output-toggle" aria-pressed="false" disabled>Enable</button></td>' : ""}
    </tr>`).join("")}</tbody></table>`;
}

export function updateChannelActivity(row: HTMLTableRowElement, state: ChannelActivity | undefined, running: boolean) {
  const total = row.querySelector<HTMLElement>(".total-cues")!;
  const button = row.querySelector<HTMLButtonElement>(".channel-output-toggle");
  const live = !!state?.enabled;
  total.textContent = (state?.status?.received ?? 0).toLocaleString();
  const latency = row.querySelector<HTMLElement>(".channel-latency");
  const roundTrip = state?.status?.connected ? state.status.relayRttMs : null;
  if (latency) latency.textContent = roundTrip == null ? "—" : `${roundTrip} ms`;
  if (button) {
    button.textContent = live ? "Disable" : "Enable";
    button.setAttribute("aria-pressed", String(live));
    const name = row.querySelector(".channel-name")!.textContent;
    button.setAttribute("aria-label", `${live ? "Disable" : "Enable"} output for ${name}`);
    button.disabled = running;
  }
  const cell = row.querySelector<HTMLElement>(".last-cue")!;
  const cue = state?.status?.lastCue;
  cell.innerHTML = cue ? `${cue.button === "previous" ? "Previous" : "Next"} <small><time datetime="${new Date(cue.receivedAt).toISOString()}" title="${escape(new Date(cue.receivedAt).toLocaleString())}">${escape(seen(cue.receivedAt))}</time></small>${cue.transmitterId ? `<small>${escape(cue.transmitterName || "Unknown name")} (${escape(cue.transmitterId)})</small>` : ""}` : "Not yet";
}

export function openChannelDialog(dialog: HTMLDialogElement, row: HTMLTableRowElement, room: string,
  rename: (name: string) => Promise<void>, lanControls = "") {
  const lan = room.startsWith("lan-");
  const name = row.querySelector(".channel-name")!.textContent!;
  const titleId = dialog.getAttribute("aria-labelledby")!;
  dialog.innerHTML = `<div class="section-heading">${channelTitle(name, titleId)}<button type="button" class="text" id="${lan ? "close-lan-channel" : "close-channel"}" autofocus>Close</button></div>
    <div class="channel-dialog-content">
      <p class="account-message" role="status" aria-live="polite"></p>
      ${lanControls}
      ${desktop ? `<div id="${lan ? "lan-output" : "channel-output"}" class="cloud-receiver"></div>` : '<p class="hint">Open this channel in Clikka Companion to configure cue outputs on your computer.</p>'}
      <div class="channel-settings clicker-dialog-actions"><button type="button" class="text" id="${lan ? "lan-delete" : "revoke-channel"}">${lan ? "Remove LAN channel" : "Revoke"}</button></div>
    </div>`;
  const saveName = bindChannelTitle(row, rename, dialog);
  dialog.classList.toggle("channel-output-dialog", desktop);
  dialog.showModal();
  const output = desktop ? mountChannelOutput(dialog.querySelector<HTMLDivElement>(".cloud-receiver")!, room, dialog.querySelector<HTMLElement>(".lan-assignments") ?? undefined) : undefined;
  dialog.onclose = () => {
    output?.dispose();
    dialog.replaceChildren();
  };
  const close = dialog.querySelector<HTMLButtonElement>("button[autofocus]")!;
  async function closeChannel() {
    if (close.disabled) return;
    close.disabled = true;
    try {
      if (output && !(await output.saveIfDirty())) return;
      if (!(await saveName())) return;
      dialog.close();
    } catch (error) {
      dialog.querySelector(".account-message")!.textContent = error instanceof Error ? error.message : String(error);
    } finally { close.disabled = false; }
  }
  close.onclick = () => void closeChannel();
  dialog.oncancel = e => { e.preventDefault(); void closeChannel(); };
  return output?.dispose;
}
