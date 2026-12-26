import { api, externalAccount } from "./account";
import { desktop } from "./native";
import { mountLocal, localExamples, type LocalEntry } from "./local-integrations";
import "./integrations.css";

type Channel = { id: string; name: string; active: number; keyId: string | null; createdAt: number | null };
type Entry = { at: number; channel: string; source: "API" | "MCP"; operation: string; status: number; outcome: string };
type View = { channels: Channel[]; log: Entry[] };
const base = "https://api.clikka.org";
const examples = {
  ...localExamples,
  status: `curl ${base}/v1/channel \\\n  -H "Authorization: Bearer $CLIKKA_KEY"`,
  cue: `curl ${base}/v1/cues \\\n  -H "Authorization: Bearer $CLIKKA_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"button":"next"}'`,
  mcp: JSON.stringify({ mcpServers: { clikka: { url: base + "/mcp", headers: { Authorization: "Bearer YOUR_KEY" } } } }, null, 2),
};
function snippet(name: keyof typeof examples, label: string) {
  return `<div class="example"><div class="integration-row"><b>${label}</b><button class="text-button" data-copy="${name}">Copy</button></div><pre id="sample-${name}">${examples[name]}</pre></div>`;
}

export function mountIntegrations(root: HTMLDivElement) {
  root.innerHTML = `<main class="integrations">
    <div class="integration-row integration-heading"><h1>Integrations</h1>
      <div class="log-filters" role="group" aria-label="Integration target">
        <button data-target="cloud" aria-pressed="true">Cloud</button>
        <button data-target="local" aria-pressed="false">Local Clikka Desktop</button>
      </div>
    </div>
    <div class="integration-panel" id="cloud-panel">
    <p class="integration-intro">Check listener status and send cues to a Cloud Channel from a script or an AI assistant.</p>
    <section aria-labelledby="access-title">
      <h2 id="access-title">Channel access</h2>
      <p id="access-prompt"></p>
      <div id="access-controls" hidden>
        <div class="integration-row">
          <select aria-label="Cloud Channel"></select>
          <span id="key-state"></span>
          <button id="key-action"></button>
        </div>
        <p class="hint">One key works for both services. Anyone with it can send live cues to every armed listener on this channel.</p>
        <div id="revoke-prompt" hidden>
          <p>Revoke this key? All scripts and MCP clients using it will lose access immediately.</p>
          <button class="secondary" id="keep-key">Cancel</button><button id="revoke-key">Revoke key</button>
        </div>
        <div id="new-key" hidden>
          <label>Save this key now. You can only see it once.<input readonly spellcheck="false" autocomplete="off"></label>
          <button data-copy="secret">Copy key</button><button class="secondary" id="hide-key">Done</button>
        </div>
      </div>
      <p class="hint" role="status"></p>
    </section>
    <div class="integration-docs">
      <section aria-labelledby="api-title">
        <h2 id="api-title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18"/></svg>REST API</h2>
        <code>${base}/v1</code>
        <p>Send the key in the <code>Authorization</code> header as <code>Bearer YOUR_KEY</code>.</p>
        <dl><dt>GET /channel</dt><dd>Read the channel ID, name and armed listener count.</dd>
        <dt>POST /cues</dt><dd>Send JSON with <code>button</code> set to <code>previous</code> or <code>next</code>.</dd></dl>
        <details><summary>API examples</summary>
          <p>Set <code>CLIKKA_KEY</code> in your environment first. Check status before sending a live cue.</p>
          ${snippet("status", "Check status")}${snippet("cue", "Send Next")}
          <p>Use JSON bodies up to 16 KB. Check the key for HTTP 401, the channel allowance for 402 and the button for 400. Both services share a limit of 120 requests per minute per key (429).</p>
        </details>
      </section>
      <section aria-labelledby="mcp-title">
        <h2 id="mcp-title"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="6" rx="1.5"/><rect x="2" y="16" width="6" height="6" rx="1.5"/><rect x="16" y="16" width="6" height="6" rx="1.5"/><path d="M12 8v4M5 16v-4h14v4"/></svg>MCP</h2>
        <code>${base}/mcp</code>
        <p>Use Model Context Protocol over Streamable HTTP with the same bearer key.</p>
        <dl><dt>channel_status</dt><dd>Read listener count without arguments.</dd>
        <dt>send_cue</dt><dd>Pass <code>{"button":"previous"}</code> or <code>{"button":"next"}</code>.</dd></dl>
        <details><summary>MCP setup</summary>
          <p>Add the server URL to a client that supports custom headers. Replace <code>YOUR_KEY</code> with the channel key in your private client settings.</p>
          ${snippet("mcp", "Client configuration")}
          <p>Connect and run <code>channel_status</code> first. Require confirmation before allowing the assistant to call <code>send_cue</code>.</p>
        </details>
      </section>
    </div>
    </div>
    <div class="integration-panel" id="local-panel" hidden></div>
    <section aria-labelledby="log-title">
      <div class="integration-row"><h2 id="log-title">API / MCP log</h2>
        <div class="log-filters" role="group" aria-label="Filter log by source">${["All","API","MCP"].map(source => `<button data-source="${source}" aria-pressed="${source === "All"}">${source}</button>`).join("")}</div>
        <button class="text-button" id="refresh-log">Refresh</button>
      </div>
      <p class="hint" id="log-info"></p>
      <div class="log-scroll"><table hidden><thead><tr><th>Time</th><th>Source</th><th id="log-channel">Channel</th><th>Action</th><th>HTTP</th><th>Result</th></tr></thead><tbody></tbody></table></div>
      <details><summary>How to read cue results</summary><p id="local-results" hidden>For standalone output, submitted means Clikka Desktop dispatched the mapping. Rejected means the output was paused, the cue expired or the mapping failed. An unknown result means Clikka Desktop could not confirm dispatch. Check the presentation before sending again.</p><p id="cloud-results">Each cue expires after 750 ms. The first listener reply determines the result. <b>Submitted</b> (API 200) means a listener accepted it. <b>Rejected</b> (409) means it expired, no listener was armed or one refused it. <b>Unknown</b> (202) means no reply arrived in time. Check the presentation before sending again.</p><p>MCP reports tool failures in its JSON response, even with HTTP 200.</p></details>
    </section>
  </main>`;

  const element = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const prompt = element("#access-prompt"), controls = element("#access-controls");
  const select = element<HTMLSelectElement>("select"), action = element<HTMLButtonElement>("#key-action");
  const secret = element<HTMLInputElement>("#new-key input"), revokePrompt = element("#revoke-prompt");
  const note = element('#cloud-panel [role="status"]'), refresh = element<HTMLButtonElement>("#refresh-log");
  let view: View | undefined, signedIn = false, pending = false, generation = 0, filter = "All";
  let loadFailed = false;
  let local = false, localLog: LocalEntry[] = [];
  const panel = element("#local-panel");
  const companion = mountLocal(panel, snippet, items => { localLog = items; displayLog(); });
  const selected = () => view?.channels.find(c => c.id === select.value);

  function hideKey() {
    secret.value = "";
    element("#new-key").hidden = revokePrompt.hidden = true;
    action.hidden = false;
    note.textContent = "";
  }

  function displayChannel() {
    const channel = selected();
    if (!channel) return;
    element("#key-state").textContent = !channel.active ? "Outside channel limit" : channel.keyId
      ? "Key created " + new Date(channel.createdAt!).toLocaleDateString() : "No key yet";
    action.textContent = channel.keyId ? "Revoke key" : "Create key";
    action.classList.toggle("secondary", !!channel.keyId);
    action.disabled = pending || (!channel.keyId && !channel.active);
  }

  function displayLog() {
    const items = (local ? localLog : view?.log ?? []).filter(row => filter === "All" || row.source === filter);
    element("#log-channel").hidden = local;
    element("#local-results").hidden = !local;
    element("#cloud-results").hidden = local;
    element("#log-title").textContent = local ? "Local API / MCP log" : "Cloud API / MCP log";
    element(".log-scroll").classList.toggle("local-log", local);
    refresh.disabled = local ? !desktop : !signedIn || pending;
    element("#log-info").textContent = local ? (!desktop ? "Open Clikka Desktop to view local activity." :
      items.length ? "Latest 100 requests this session · Local time · Refreshes every 5 seconds" : "No matching local requests this session.") :
      externalAccount ? "Activity is available in Clikka Desktop." :
      !signedIn ? "Sign in to view channel activity." : loadFailed ? "Could not refresh activity. Try Refresh again." :
      !view ? "Loading activity…" :
      items.length ? "Latest 100 requests across all channels · Local time · Refreshes every 15 seconds" : `No ${filter === "All" ? "" : filter + " "}requests yet.`;
    const today = new Date().toDateString();
    const body = element<HTMLTableSectionElement>("tbody");
    body.replaceChildren();
    element("table").hidden = !items.length;
    for (const item of items) {
      const row = body.insertRow();
      const date = new Date(item.at);
      const time = row.insertCell();
      time.textContent = date.toDateString() === today ? date.toLocaleTimeString() : date.toLocaleString();
      time.title = date.toLocaleString();
      row.insertCell().textContent = item.source;
      const channel = row.insertCell();
      channel.hidden = local;
      if ("channel" in item) channel.textContent = String(item.channel);
      for (const value of [item.operation, item.status, item.outcome]) row.insertCell().textContent = String(value);
      row.dataset.outcome = item.outcome;
    }
  }

  async function run(work: (current: () => boolean) => Promise<void>) {
    if (pending || !signedIn || root.hidden || local) return;
    const id = generation, current = () => generation === id;
    pending = refresh.disabled = true;
    action.disabled = true;
    element<HTMLButtonElement>("#revoke-key").disabled = true;
    try { await work(current); }
    catch (e) { if (current()) note.textContent = e instanceof Error ? e.message : "Unable to load integrations."; }
    finally {
      if (current()) {
        pending = refresh.disabled = false;
        element<HTMLButtonElement>("#revoke-key").disabled = false;
        displayChannel();
      }
    }
  }

  function load() {
    return run(async current => {
      let data: View;
      try { data = await api<View>("/api/integrations"); }
      catch (error) {
        if (!current()) return;
        loadFailed = true;
        if (!view) prompt.textContent = "Could not load channel access.";
        displayLog();
        throw error;
      }
      if (!current()) return;
      if (loadFailed) note.textContent = "";
      loadFailed = false;
      if (JSON.stringify(data.channels) !== JSON.stringify(view?.channels)) {
        const previous = selected();
        view = data;
        select.replaceChildren(...data.channels.map(c => new Option(c.name, c.id)));
        if (previous && data.channels.some(c => c.id === previous.id)) select.value = previous.id;
        if (previous?.keyId !== selected()?.keyId) hideKey();
        controls.hidden = !data.channels.length;
        prompt.hidden = !controls.hidden;
        prompt.innerHTML = 'Create a channel in <a href="#account">Cloud</a> to get a key.';
      }
      view = data;
      displayLog();
    });
  }

  function reset() {
    generation++;
    pending = false;
    view = undefined;
    loadFailed = false;
    hideKey();
    select.replaceChildren();
    controls.hidden = true;
    prompt.hidden = false;
    prompt.innerHTML = externalAccount ? 'Manage keys and view activity in <a href="https://clikka.org/#downloads" target="_blank" rel="noopener">Clikka Desktop</a>.'
      : signedIn ? "Loading channels…" : '<a href="#account">Sign in to Cloud</a> to create a channel key and view activity.';
    displayLog();
    if (root.hidden || !local) companion.hide();
    if (!root.hidden && local) void companion.refresh();
    else if (!root.hidden && signedIn) void load();
  }

  select.onchange = () => { hideKey(); displayChannel(); };
  element("#hide-key").onclick = element("#keep-key").onclick = hideKey;
  action.onclick = () => {
    if (selected()?.keyId) { action.hidden = true; revokePrompt.hidden = false; return; }
    void changeKey(false);
  };
  element("#revoke-key").onclick = () => void changeKey(true);
  async function changeKey(revoke: boolean) {
    const channel = selected();
    if (!channel) return;
    await run(async current => {
      controls.inert = true;
      try {
        if (revoke) {
          await api("/api/integrations/revoke", { room: channel.id, keyId: channel.keyId });
          if (!current()) return;
          channel.keyId = channel.createdAt = null;
          hideKey();
          note.textContent = "Key revoked.";
        } else {
          const result = await api<{ secret: string; keyId: string; createdAt: number }>("/api/integrations/create", { room: channel.id });
          if (!current()) return;
          channel.keyId = result.keyId;
          channel.createdAt = result.createdAt;
          secret.value = result.secret;
          action.hidden = true;
          element("#new-key").hidden = false;
          note.textContent = "";
        }
      } finally { controls.inert = false; }
    });
  }

  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-copy]")) button.onclick = async () => {
    const name = button.dataset.copy!;
    const field = name === "secret" ? secret : name === "localSecret" ? element<HTMLInputElement>("#local-key input") : undefined;
    const value = field ? field.value : examples[name as keyof typeof examples];
    const label = name === "secret" ? "Copy key" : name === "localSecret" ? "Copy local key" : "Copy";
    try { await navigator.clipboard.writeText(value); button.textContent = "Copied"; }
    catch {
      if (field) field.select();
      else window.getSelection()?.selectAllChildren(element("#sample-" + name));
      button.textContent = "Copy selection manually";
    }
    setTimeout(() => { button.textContent = label; }, 2000);
  };
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-source]")) button.onclick = () => {
    filter = button.dataset.source!;
    for (const b of root.querySelectorAll<HTMLButtonElement>("[data-source]")) b.setAttribute("aria-pressed", String(b === button));
    displayLog();
  };
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-target]")) button.onclick = () => {
    if (local === (button.dataset.target === "local")) return;
    local = button.dataset.target === "local";
    panel.hidden = !local;
    element("#cloud-panel").hidden = local;
    for (const b of root.querySelectorAll<HTMLButtonElement>("[data-target]")) b.setAttribute("aria-pressed", String(b === button));
    reset();
  };
  refresh.onclick = () => { if (local) void companion.refresh(); else void load(); };
  setInterval(() => { if (!document.hidden && !root.hidden && local) void companion.refresh(); }, 5000);
  window.addEventListener("clikka:account", e => {
    const active = (e as CustomEvent<boolean>).detail;
    if (signedIn !== active) { signedIn = active; reset(); }
  });
  window.addEventListener("clikka:navigate", reset);
  setInterval(() => { if (!document.hidden && !root.hidden && signedIn && !local) void load(); }, 15000);
}
