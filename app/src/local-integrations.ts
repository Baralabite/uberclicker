import tools from "../../contracts/companion-tools.json";
import { desktop, nativeInvoke } from "./native";
import { mountChannelOutput } from "./receiver";

const base = "http://127.0.0.1:49725";
export const localExamples = {
  localStatus: `curl ${base}/v1/tools \\\n  -H "Authorization: Bearer $CLIKKA_LOCAL_KEY"`,
  localCall: `curl ${base}/v1/get_channel \\\n  -H "Authorization: Bearer $CLIKKA_LOCAL_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"room":"local"}'`,
  localMcp: JSON.stringify({ mcpServers: { "clikka-desktop": { url: base + "/mcp", headers: { Authorization: "Bearer YOUR_LOCAL_KEY" } } } }, null, 2),
};

export interface LocalEntry { at: number; source: "API" | "MCP"; operation: string; status: number; outcome: string }
type LocalStatus = { enabled: boolean; error?: string; log: LocalEntry[] };

export function mountLocal(root: HTMLElement, snippet: (key: keyof typeof localExamples, label: string) => string, log: (items: LocalEntry[]) => void) {
  root.innerHTML = `<p class="integration-intro">Control Clikka Desktop on this computer. Standalone output works offline without a Cloud account.</p>
    <section aria-labelledby="local-title">
      <div class="integration-row"><h2 id="local-title">Local access</h2><span id="local-state"></span>
        <button class="secondary" id="local-mappings" hidden>Output settings</button>
        <button id="local-toggle" disabled>Enable server</button>
      </div>
      <p class="hint">${desktop ? "Only give this key to trusted clients. They can send live cues, edit outputs and USB devices, and manage your signed-in Cloud Channels. Access resumes when Clikka Desktop restarts." : 'Enable the server in <a href="https://clikka.org/#downloads" target="_blank" rel="noopener">Clikka Desktop</a> on the same computer as your client.'}</p>
      <div id="local-key" hidden>
        <label>Save your local key now. It is shown only once.<input readonly autocomplete="off" spellcheck="false"></label>
        <button data-copy="localSecret">Copy local key</button><button class="secondary" id="local-done">Done</button>
      </div>
      <div id="local-stop" hidden><p>Disable the listener, revoke this key and pause standalone output?</p>
        <button class="secondary" id="local-cancel">Cancel</button> <button id="local-revoke">Disable and revoke</button>
      </div>
      <p class="hint" id="local-note" role="status"></p>
    </section>
    <div class="integration-docs">
      <section><h2>Local HTTP API</h2><code>${base}/v1</code>
        <p>Use <code>Authorization: Bearer YOUR_LOCAL_KEY</code>. Send JSON from a local script.</p>
        <dl><dt>GET /tools</dt><dd>List operations and arguments.</dd>
          <dt>POST /{operation}</dt><dd>Send an argument object or <code>{}</code> when no arguments are required.</dd></dl>
        <details><summary>API examples</summary><p>Set <code>CLIKKA_LOCAL_KEY</code> in your environment. Each example is read-only.</p>
        ${snippet("localStatus", "Discover operations")}${snippet("localCall", "Read standalone output")}</details>
      </section>
      <section><h2>Local MCP</h2><code>${base}/mcp</code>
        <p>Connect with Streamable HTTP using the local bearer key. Require confirmation for changes and live cues.</p>
        <dl><dt>companion_status</dt><dd>Inspect the window and loaded outputs.</dd>
          <dt>get_channel</dt><dd>Use <code>{"room":"local"}</code> for standalone mappings or a Cloud Channel ID.</dd></dl>
        <details><summary>MCP setup</summary><p>Replace <code>YOUR_LOCAL_KEY</code> in private client settings. Start with <code>companion_status</code>.</p>
        ${snippet("localMcp", "Client configuration")}</details>
      </section>
    </div>
    <section class="tool-guide">
      <details><summary>All ${tools.length} local operations</summary>
        <p>API operations and MCP tools take the same arguments. For standalone output, review <b>Output settings</b> before calling <code>set_output</code> with <code>{"room":"local","enabled":true}</code>. The default keys are Page Up and Page Down. Call <code>pause_all</code> to stop every output.</p>
        <p>Cloud account actions require sign-in. USB edits require the connected device ID and current configuration revision. Sign-in, billing and firmware installation confirmations stay in Clikka Desktop.</p>
        <dl>${tools.map(t => `<dt><code>${t.name}</code></dt><dd>${t.description}<br><code>${Object.entries(t.args).map(([key,value]) => key + " (" + (Array.isArray(value) ? value.join(" | ") : value) + ")").join(", ") || "{}"}</code></dd>`).join("")}</dl>
      </details>
    </section>`;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const toggle = el<HTMLButtonElement>("#local-toggle"), mappings = el<HTMLButtonElement>("#local-mappings");
  const secret = el<HTMLInputElement>("#local-key input"), note = el("#local-note");
  const dialog = document.createElement("dialog");
  dialog.className = "account-dialog channel-output-dialog";
  dialog.setAttribute("aria-label", "Standalone output settings");
  dialog.innerHTML = '<div class="section-heading"><h2>Standalone output</h2><button class="text-button">Close</button></div><div class="cloud-receiver"></div>';
  root.closest("#page-integrations")!.append(dialog);
  let output: ReturnType<typeof mountChannelOutput> | undefined;
  let enabled = false, busy = false, version = 0;
  function clear() {
    secret.value = "";
    el("#local-key").hidden = el("#local-stop").hidden = true;
    toggle.hidden = !desktop;
  }
  mappings.onclick = () => {
    output = mountChannelOutput(dialog.querySelector<HTMLDivElement>(".cloud-receiver")!, "local");
    dialog.showModal();
  };
  const close = async () => {
    if (!output || await output.saveIfDirty()) dialog.close();
  };
  dialog.querySelector("button")!.onclick = () => void close();
  dialog.oncancel = event => { event.preventDefault(); void close(); };
  dialog.onclose = () => { output?.dispose(); output = undefined; dialog.querySelector(".cloud-receiver")!.replaceChildren(); };

  async function update(action?: "enable" | "disable") {
    if (!desktop || busy || root.hidden) return;
    const current = version;
    busy = toggle.disabled = true;
    el<HTMLButtonElement>("#local-revoke").disabled = true;
    try {
      if (action === "enable") {
        const created = await nativeInvoke<{ secret: string }>("local_enable");
        if (current !== version) return;
        secret.value = created.secret;
        el("#local-key").hidden = false;
      }
      if (action === "disable") {
        await nativeInvoke("local_disable");
        if (current !== version) return;
        clear();
      }
      const status = await nativeInvoke<LocalStatus>("local_status");
      if (current !== version) return;
      enabled = status.enabled || !!status.error;
      note.textContent = status.error || "";
      el("#local-state").textContent = status.enabled ? "Listening" : "Off";
      el("#local-state").classList.toggle("listening", status.enabled);
      mappings.hidden = !status.enabled;
      toggle.textContent = enabled ? "Disable" : "Enable server";
      toggle.classList.toggle("secondary", enabled);
      log(status.log);
    } catch (e) { if (current === version) note.textContent = String(e); }
    finally {
      busy = toggle.disabled = false;
      el<HTMLButtonElement>("#local-revoke").disabled = false;
    }
  }
  toggle.onclick = () => {
    if (!enabled) void update("enable");
    else { clear(); toggle.hidden = true; el("#local-stop").hidden = false; }
  };
  el("#local-revoke").onclick = () => void update("disable");
  el("#local-done").onclick = el("#local-cancel").onclick = clear;
  clear();
  return {
    refresh: () => update(),
    hide() { version++; clear(); note.textContent = ""; },
  };
}
