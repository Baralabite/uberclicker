import { nativeInvoke } from "./native";

export interface CueRow {
  number: number;
  receivedAt: number;
  button: string;
  transmitterId: string;
  transmitterName: string;
  method: string;
  idempotencyKey: string;
  action: string;
  result: string;
}

export const cueLogMarkup = `<section class="cue-log" aria-label="Cue log">
  <div class="section-heading"><h3>Cue log</h3>
    <div class="output-controls">
      <button type="button" class="secondary" data-export="csv">Export CSV</button>
      <button type="button" class="secondary" data-export="json">Export JSON</button>
    </div>
  </div>
  <p class="small log-note">Last 500 arrivals in this session, newest first. Times are local.</p>
  <p class="small log-export" role="status"></p>
  <ol class="cue-rows" tabindex="0" aria-label="Received cues"></ol>
  <p class="small log-empty">No cues received yet.</p>
</section>`;

function rowElement(row: CueRow) {
  const item = document.createElement("li");
  function field(tag: string, value: string, className: string) {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = value;
    item.append(el);
    return el;
  }
  const date = new Date(row.receivedAt);
  field("time", date.toTimeString().slice(0, 8) + "." + String(date.getMilliseconds()).padStart(3, "0"), "log-time").title = date.toLocaleString();
  field("strong", row.button === "previous" ? "Previous" : "Next", "log-button");
  field("span", row.method, "log-method");
  field("span", row.transmitterName || "Unknown remote", "log-source");
  field("code", row.transmitterId || "No ID", "log-id");
  field("span", row.action, "log-action");
  field("code", row.idempotencyKey, "log-key").title = "Idempotency key";
  item.dataset.result = row.result;
  return item;
}

export function mountCueLog(root: HTMLElement, room: string) {
  const list = root.querySelector<HTMLOListElement>(".cue-rows")!;
  const note = root.querySelector<HTMLElement>(".log-export")!;
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-export]")) {
    button.onclick = async () => {
      try {
        const path = await nativeInvoke<string>("export_channel_log", { room, format: button.dataset.export });
        note.textContent = `Saved to ${path}`;
      } catch (e) { note.textContent = String(e); }
    };
  }
  let revision = 0, loading = false;
  return async (next: number) => {
    if (!next || revision === next || loading) return;
    loading = true;
    try {
      const rows = await nativeInvoke<CueRow[]>("channel_log", { room });
      const top = list.scrollTop;
      const previousHeight = list.scrollHeight;
      const existing = new Map(Array.from(list.children).map(el => [Number((el as HTMLElement).dataset.number), el]));
      const items = rows.map(row => {
        const current = existing.get(row.number);
        if (current && (current as HTMLElement).dataset.result === row.result) return current;
        const li = rowElement(row);
        li.dataset.number = String(row.number);
        return li;
      });
      list.replaceChildren(...items);
      if (top > 0) list.scrollTop = top + list.scrollHeight - previousHeight;
      root.querySelector<HTMLElement>(".log-empty")!.hidden = rows.length > 0;
      revision = next;
    } catch (e) { note.textContent = `Couldn’t read cue log. ${String(e)}`; }
    finally { loading = false; }
  };
}
