import { nativeInvoke as invoke } from "./native";
import { bindChannelTitle, channelTable, escape, openChannelDialog, updateChannelActivity, type ChannelActivity } from "./channel-ui";
import type { DeviceIdentity } from "../../contracts/device-identity";
import "./lan.css";

type Discovered = DeviceIdentity & { addresses: string[]; port: number };
type Channel = { room: string; name: string; remotes: DeviceIdentity[]; enabled: boolean; connected: string[] };

const hasRemote = (channel: Channel, id: string) => channel.remotes.some(remote => remote.transmitterId === id);

function withRemote(channel: Channel, { transmitterId, transmitterName }: DeviceIdentity, add: boolean) {
  return add ? [...channel.remotes, { transmitterId, transmitterName }]
    : channel.remotes.filter(remote => remote.transmitterId !== transmitterId);
}

export function mountLan(root: HTMLDivElement) {
  root.innerHTML = `<main class="account-page lan-page">
    <p id="lan-message" role="status" aria-live="polite" class="account-message"></p>
    <p id="lan-load-error" role="status" class="account-message"></p>
    <section class="clickers-section" aria-labelledby="lan-remotes-title">
      <div class="section-heading"><h1 id="lan-remotes-title">Cue Remote</h1>
        <button type="button" id="discover-lan" aria-controls="lan-pairing" aria-expanded="false">Discover</button></div>
      <table class="clickers-table"><caption class="sr-only">Remotes assigned to LAN channels</caption>
        <thead><tr><th scope="col">Remote</th><th scope="col">Channels</th><th scope="col">Status</th><th scope="col">Cues</th></tr></thead>
        <tbody id="lan-remotes"></tbody>
      </table>
      <div id="lan-pairing" class="clicker-pairing" hidden>
        <h3>Discovered remotes</h3><p>Connect your remote to the same local network as this computer.</p>
        <ul class="pairing-help"><li><strong>M5:</strong> Configure Wi-Fi and add the LAN channel action to Previous and Next.</li>
          <li><strong>Phone:</strong> Choose LAN in Cue settings and keep the app open.</li></ul>
        <div id="lan-nearby"></div>
        <div class="pairing-actions"><button type="button" class="secondary" id="cancel-discovery">Cancel</button></div>
      </div>
    </section>
    <dialog id="lan-remote-dialog" class="clicker-dialog" aria-labelledby="lan-remote-title"></dialog>
    <section class="channels-section" aria-labelledby="lan-channels-title">
      <div class="section-heading"><h2 id="lan-channels-title">LAN Channels <span class="channel-quantity"></span></h2>
        <button type="button" id="new-lan-channel">Add Channel</button></div>
      <div id="lan-channels"></div>
      <dialog id="lan-create-dialog" class="account-dialog" aria-labelledby="lan-create-title">
        <div class="section-heading"><h2 id="lan-create-title">Add LAN Channel</h2><button class="text" type="button" data-close>Close</button></div>
        <p role="status" aria-live="polite" class="account-message"></p>
        <form><label>Channel name<input name="name" required maxlength="80" autofocus placeholder="Main stage"></label>
          <p class="hint">LAN channels are free and saved on this computer. Add remotes on your local network to receive cues.</p>
          <button type="submit">Create channel</button></form>
      </dialog>
      <dialog id="lan-channel-dialog" class="account-dialog channel-dialog" aria-labelledby="lan-channel-title"></dialog>
      <dialog id="lan-remove-dialog" class="account-dialog" aria-labelledby="lan-remove-title" aria-describedby="lan-remove-description">
        <div class="section-heading"><h2 id="lan-remove-title">Remove LAN channel?</h2></div>
        <p id="lan-remove-description">This will stop output and permanently remove <strong id="lan-remove-name"></strong>,
          its remote assignments and its output mappings from this computer.</p>
        <p class="account-message" role="alert"></p>
        <div class="clicker-dialog-actions">
          <button type="button" data-close autofocus>Cancel</button>
          <button type="button" class="text" id="confirm-lan-delete">Remove channel</button>
        </div>
      </dialog>
    </section>
  </main>`;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>("#" + id)!;
  const list = el("lan-channels"), loadError = el("lan-load-error");
  const dialog = el<HTMLDialogElement>("lan-channel-dialog"), create = el<HTMLDialogElement>("lan-create-dialog");
  const removeDialog = el<HTMLDialogElement>("lan-remove-dialog");
  const remoteDialog = el<HTMLDialogElement>("lan-remote-dialog");
  const discover = el<HTMLButtonElement>("discover-lan"), pairing = el("lan-pairing");
  let channels: Channel[] = [], devices: Discovered[] = [], current = "";
  let scanError = "", revision = 0;
  let busy = false, refreshing = false, timer: ReturnType<typeof setInterval> | undefined;
  const channelFor = (room: string) => channels.find(channel => channel.room === room)!;
  const deviceFor = (id: string) => devices.find(device => device.transmitterId === id);
  const rows = () => [...list.querySelectorAll<HTMLTableRowElement>("[data-channel]")];

  function showDiscovery(show: boolean) {
    pairing.hidden = !show;
    discover.setAttribute("aria-expanded", String(show));
    if (!show) discover.focus();
  }
  discover.onclick = () => showDiscovery(!!pairing.hidden);
  el("cancel-discovery").onclick = () => showDiscovery(false);

  function renderRemotes() {
    const assigned = new Map<string, DeviceIdentity>();
    for (const channel of channels) {
      for (const remote of channel.remotes) assigned.set(remote.transmitterId, deviceFor(remote.transmitterId) ?? remote);
    }
    const body = el("lan-remotes");
    body.innerHTML = [...assigned].map(([id, remote]) => {
      const routes = channels.filter(channel => hasRemote(channel, id));
      const status = routes.some(channel => channel.connected.includes(id)) ? "Connected" : deviceFor(id) ? "Available" : "Offline";
      return `<tr data-clicker="${escape(id)}"><th scope="row"><div class="clicker-name-row">
        <button type="button" class="clicker-name">${escape(remote.transmitterName)}</button></div>
        <small class="remote-device-id">${escape(id)}</small></th>
        <td>${routes.map(channel => escape(channel.name)).join(", ")}</td><td>${status}</td>
        <td><button type="button" class="secondary clicker-pause-toggle" aria-label="Edit channels for ${escape(remote.transmitterName)}">Edit</button></td></tr>`;
    }).join("") || '<tr><td colspan="4">No remotes added. Choose Discover to find remotes on your LAN.</td></tr>';
    for (const row of body.querySelectorAll<HTMLTableRowElement>("[data-clicker]")) {
      row.onclick = () => openRemote(assigned.get(row.dataset.clicker!)!);
    }
    const nearby = devices.filter(device => !assigned.has(device.transmitterId));
    remoteList(el("lan-nearby"), nearby, "Add", openRemote);
    if (!dialog.open) return;
    const channel = channelFor(current);
    if (!channel) { dialog.close(); return; }
    el("lan-summary").textContent = `LAN remotes (${channel.remotes.length})`;
    el("lan-help").textContent = channel.enabled ? "Disable output to edit this channel or its remotes."
      : "Enable LAN mode on remotes connected to the same local network.";
    remoteList(el("lan-added"), channel.remotes, "Remove", remote => changeRemote(channel, remote, false), channel);
    remoteList(el("lan-discovered"), devices.filter(device => !hasRemote(channel, device.transmitterId)),
      "Add", remote => changeRemote(channel, remote, true), channel);
    setRenameState(dialog, channel);
  }

  function remoteList(container: HTMLElement, remotes: DeviceIdentity[], action: string,
    choose: (remote: DeviceIdentity) => void, channel?: Channel) {
    container.innerHTML = remotes.map(remote => {
      const id = remote.transmitterId, found = deviceFor(id);
      const status = channel?.connected.includes(id) ? "Connected" : found ? found.addresses.join(", ") : "Offline";
      return `<div class="lan-row"><div><strong>${escape(found?.transmitterName ?? remote.transmitterName)}</strong>
        <small class="remote-device-id">${escape(id)} · ${escape(status)}</small></div>
        <button type="button" class="secondary" ${channel?.enabled ? "disabled" : ""}>${action}</button></div>`;
    }).join("");
    container.querySelectorAll("button").forEach((button, index) => { button.onclick = () => choose(remotes[index]); });
    if (action === "Add" && scanError) container.insertAdjacentHTML("beforeend", `<p class="hint">${escape(scanError)}</p>`);
    else if (!remotes.length) container.innerHTML = `<p class="hint">${action === "Remove" ? "No remotes added yet."
      : devices.length ? "All discovered remotes are already added." : "Looking for LAN-enabled remotes…"}</p>`;
  }

  function openRemote(remote: DeviceIdentity) {
    const id = remote.transmitterId;
    const assigned = channels.filter(channel => hasRemote(channel, id));
    const locked = assigned.some(channel => channel.enabled);
    remoteDialog.innerHTML = `<div class="section-heading"><h2 id="lan-remote-title">${escape(remote.transmitterName)}</h2>
      <button type="button" class="text" data-close>Close</button></div>
      <p class="remote-device-id">Device ID ${escape(id)}</p><p role="status" aria-live="polite" class="account-message"></p>
      <form><fieldset class="channel-choices"><legend>Send Cues</legend>
        ${channels.map(channel => `<label><input type="checkbox" name="channel" value="${escape(channel.room)}"
          ${channel.enabled ? "disabled" : ""} ${hasRemote(channel, id) ? "checked" : ""}>
          <span>${escape(channel.name)}${channel.enabled ? "<small>Disable output to change this assignment.</small>" : ""}</span></label>`).join("")
          || "<p>No LAN channels yet. Close this dialog and choose Add Channel.</p>"}
      </fieldset><div class="clicker-dialog-actions"><button type="submit" ${channels.some(channel => !channel.enabled) ? "" : "disabled"}>Save</button>
        ${assigned.length ? `<button type="button" class="text" id="remove-remote" ${locked ? "disabled" : ""}>Remove</button>` : ""}</div></form>
      <section hidden><p>Remove this remote from all LAN channels on this computer? You can add it again through Discover.</p>
        <div class="clicker-dialog-actions"><button type="button" id="cancel-remove">Cancel</button>
        <button type="button" class="text" id="confirm-remove">Remove remote</button></div></section>`;
    const form = remoteDialog.querySelector("form")!, confirmation = remoteDialog.querySelector("section")!;
    const notice = remoteDialog.querySelector(".account-message")!;
    const remove = el<HTMLButtonElement>("remove-remote");
    function confirmRemove(show: boolean) {
      form.hidden = show;
      confirmation.hidden = !show;
      notice.textContent = "";
      (show ? el("cancel-remove") : remove).focus();
    }
    if (remove) remove.onclick = () => confirmRemove(true);
    el("cancel-remove").onclick = () => confirmRemove(false);
    el("confirm-remove").onclick = () => saveRoutes(new Set());
    form.onsubmit = event => {
      event.preventDefault();
      const checked = [...form.querySelectorAll<HTMLInputElement>("input:checked")].map(input => input.value);
      if (!checked.length) {
        if (assigned.length) confirmRemove(true);
        else notice.textContent = "Choose at least one LAN channel.";
        return;
      }
      saveRoutes(new Set(checked));
    };
    function saveRoutes(rooms: Set<string>) {
      void run(async () => {
        // Add new routes first so a failed move keeps the original assignment.
        const changes = channels.filter(channel => hasRemote(channel, id) !== rooms.has(channel.room));
        changes.sort((a, b) => Number(rooms.has(b.room)) - Number(rooms.has(a.room)));
        for (const channel of changes) {
          await update(channel, channel.name, withRemote(channel, remote, rooms.has(channel.room)));
        }
        remoteDialog.close();
        showDiscovery(false);
      });
    }
    remoteDialog.showModal();
  }

  function setRenameState(container: HTMLElement, channel: Channel) {
    const button = container.querySelector<HTMLButtonElement>(".rename-channel")!;
    button.disabled = channel.enabled;
    button.title = channel.enabled ? "Disable output to rename this LAN channel" : "Rename channel";
  }

  function renderChannels() {
    root.querySelector(".channel-quantity")!.textContent = `(${channels.length})`;
    list.innerHTML = channels.length ? channelTable(channels.map(channel => ({ id: channel.room, name: channel.name })), "LAN")
      : '<div class="channels-empty"><p>Create a LAN channel to start receiving cues on your local network.</p></div>';
    for (const row of rows()) {
      const room = row.dataset.channel!;
      const saveName = bindChannelTitle(row, name => rename(room, name));
      row.onclick = async () => { if (await saveName()) openChannel(room); };
      row.querySelector<HTMLButtonElement>(".channel-output-toggle")!.onclick = event => {
        event.stopPropagation();
        void run(() => invoke("channel_enable", { room, enabled: !channelFor(room).enabled }));
      };
    }
  }

  function openChannel(room: string) {
    const row = rows().find(row => row.dataset.channel === room);
    if (!row || root.hidden) return;
    current = room;
    openChannelDialog(dialog, row, room, name => rename(room, name), `
      <details class="lan-assignments" ${channelFor(room).remotes.length ? "" : "open"}>
        <summary id="lan-summary"></summary><p class="hint" id="lan-help"></p>
        <h3>Added remotes</h3><div id="lan-added"></div>
        <h3>Discovered remotes</h3><div id="lan-discovered"></div>
      </details>`);
    el("lan-delete").onclick = () => {
      el("lan-remove-name").textContent = channelFor(room).name;
      removeDialog.querySelector(".account-message")!.textContent = "";
      removeDialog.showModal();
    };
    renderRemotes();
  }

  el("confirm-lan-delete").onclick = () => {
    const room = current;
    void run(async () => {
      await invoke("lan_delete", { room, stopOutput: true });
      removeDialog.close();
      dialog.close();
      channels = channels.filter(channel => channel.room !== room);
      renderChannels();
      el("new-lan-channel").focus();
    }, removeDialog);
  };

  async function update(channel: Channel, name: string, remotes: DeviceIdentity[]) {
    await invoke("lan_update", { room: channel.room, name, remotes });
    channel.name = name;
    channel.remotes = remotes;
  }
  function changeRemote(channel: Channel, remote: DeviceIdentity, add: boolean) {
    const latest = channelFor(channel.room);
    void run(() => update(latest, latest.name, withRemote(latest, remote, add)));
  }
  async function rename(room: string, name: string) {
    const channel = channelFor(room);
    if (busy) throw Error("Wait for the LAN channel to finish updating.");
    busy = true;
    revision++;
    try {
      await update(channel, name, channel.remotes);
      renderRemotes();
    } finally { busy = false; }
  }

  async function run(action: () => Promise<void>, surface = root.querySelector<HTMLElement>("dialog[open]") ?? root) {
    if (busy) return;
    busy = true;
    revision++;
    const notice = surface === root ? el("lan-message") : surface.querySelector(".account-message")!;
    notice.textContent = "";
    surface.inert = true;
    try { await action(); }
    catch (error) { notice.textContent = String(error); }
    finally {
      surface.inert = false;
      busy = false;
      renderRemotes();
      await refresh();
    }
  }

  async function refresh() {
    if (refreshing || busy || root.hidden) return;
    refreshing = true;
    const before = revision;
    try {
      const [next, found, activity] = await Promise.allSettled([
        invoke<Channel[]>("lan_channels"), invoke<Discovered[]>("lan_discover"),
        invoke<Record<string, ChannelActivity>>("channel_activity"),
      ]);
      if (before !== revision || root.hidden) return;
      loadError.textContent = next.status === "rejected" ? String(next.reason) : "";
      if (next.status === "rejected") return;
      const previous = JSON.stringify([channels, devices, scanError]);
      const changed = !list.childElementCount || channels.length !== next.value.length
        || channels.some(channel => !next.value.some(item => item.room === channel.room));
      channels = next.value;
      scanError = found.status === "rejected" ? String(found.reason) : "";
      devices = found.status === "fulfilled" ? found.value : [];
      if (changed) renderChannels();
      if (changed || previous !== JSON.stringify([channels, devices, scanError])) renderRemotes();
      for (const row of rows()) {
        const channel = channelFor(row.dataset.channel!);
        setRenameState(row, channel);
        row.querySelector(".channel-remotes")!.textContent = `${channel.connected.length} of ${channel.remotes.length}`;
        const state = activity.status === "fulfilled" ? activity.value[channel.room] : undefined;
        updateChannelActivity(row, { enabled: channel.enabled, status: state?.status }, false);
      }
    } finally { refreshing = false; }
  }

  dialog.addEventListener("close", () => { removeDialog.close(); current = ""; void refresh(); });
  root.addEventListener("click", event => {
    if (event.target instanceof Element && event.target.matches("[data-close]")) event.target.closest("dialog")?.close();
  });
  const createForm = create.querySelector("form")!;
  el("new-lan-channel").onclick = () => {
    createForm.reset();
    create.querySelector(".account-message")!.textContent = "";
    create.showModal();
  };
  createForm.onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      const name = String(new FormData(createForm).get("name")).trim();
      const room = await invoke<string>("lan_create", { name });
      create.close();
      channels.push({ room, name, remotes: [], enabled: false, connected: [] });
      renderChannels();
      openChannel(room);
    });
  };
  function navigate() {
    if (root.hidden) {
      for (const modal of root.querySelectorAll<HTMLDialogElement>("dialog[open]")) modal.close();
      clearInterval(timer); timer = undefined;
    } else {
      void refresh();
      timer ??= setInterval(() => void refresh(), 1000);
    }
  }
  window.addEventListener("clikka:navigate", navigate);
}
