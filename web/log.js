/* PalmYield change log (PYLOG): every action on a block is recorded, so its effect can be checked cycles later.
   Saved in this browser for the POC (localStorage); in production, saved to the database for the whole team.
   An entry: { block, date, type, what, by, expect, file } plus id, at (time saved) and baseline (yield when logged).
   The attachment keeps only its file name. Work order history feeds the same timeline (timeline(block)). */
(function () {
  const KEY = "py.changelog.v1";
  const ORDERS_KEY = "py.orders.v3";  // the work order board in app.js
  const TYPES = [["liming", "Liming"], ["fertilizer", "Fertilizer"], ["drain", "Drain work"], ["pest", "Pest control"], ["other", "Other"]];
  const TYPE_ICON = { liming: "🪨", fertilizer: "🌱", drain: "💧", pest: "🐛", other: "📝", order: "☑" };
  const typeLabel = (k) => (TYPES.find(([t]) => t === k) || [, k === "order" ? "Work order" : "Other"])[1];
  const today = () => new Date().toISOString().slice(0, 10);
  const BLOCK_ID = /^EST\d{3}-D\d{2}-B\d{2}$/;

  function read(key, d) { try { const v = localStorage.getItem(key); return v == null ? d : JSON.parse(v); } catch { return d; } }
  function write(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { dispatchEvent(new Event("py-store-full")); return false; }
    dispatchEvent(new Event("py-log"));
    return true;
  }
  const all = () => { const l = read(KEY, []); return Array.isArray(l) ? l : []; };
  const newest = (a, b) => (b.date || "").localeCompare(a.date || "") || (b.at || "").localeCompare(a.at || "");
  const fileName = (f) => !f ? "" : typeof f === "string" ? f.split(/[\\/]/).pop() : f.name || "";

  /* Record one change. Returns the saved entry; throws if the block or the description is missing. */
  function add(entry) {
    const e = entry || {};
    const block = String(e.block || "").trim().toUpperCase();
    const what = String(e.what || "").trim();
    if (!BLOCK_ID.test(block)) throw new Error("Give a block ID, for example EST001-D01-B01");
    if (!what) throw new Error("Say what was done");
    const date = /^\d{4}-\d{2}-\d{2}$/.test(e.date || "") ? e.date : today();
    const saved = {
      id: "log" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      block, date, what: what.slice(0, 500),
      type: TYPES.some(([t]) => t === e.type) ? e.type : "other",
      by: String(e.by || "").trim().slice(0, 60),
      expect: String(e.expect || "").trim().slice(0, 200),
      file: fileName(e.file).slice(0, 120),
      baseline: typeof e.baseline === "number" && isFinite(e.baseline) ? e.baseline : null,
      at: new Date().toISOString(),
    };
    if (!write([saved, ...all()].slice(0, 2000))) throw new Error("Storage on this device is full: the entry was not kept");
    return saved;
  }

  /* Entries for one block (newest first), or every entry when no block is given. */
  function list(block) {
    const id = block ? String(block).toUpperCase() : null;
    return all().filter((e) => !id || e.block === id).sort(newest);
  }

  function remove(id) { write(all().filter((e) => e.id !== id)); }
  function clear() { write([]); }

  /* Work order events for a block, in the same shape as log entries. */
  function orderEvents(block) {
    const o = (read(ORDERS_KEY, {}) || {})[String(block || "").toUpperCase()];
    if (!o) return [];
    const st = { todo: "To do", inprog: "Started", done: "Done" };
    return (o.history || []).map((h, i) => ({
      id: `wo-${o.id}-${i}`, source: "order", type: "order", block: o.id, date: (h.at || "").slice(0, 10), at: h.at, by: h.by || "",
      what: h.kind === "created" ? `Work order created: ${o.action}` : h.kind === "status" ? `Work order ${(st[h.v] || h.v).toLowerCase()}${h.v === "done" && o.proof && o.proof.note ? `: ${o.proof.note}` : ""}`
        : h.kind === "owner" ? `Work order assigned to ${h.v}` : h.kind === "due" ? `Work order due date set to ${h.v}` : `Work order: ${h.v || h.kind}`,
      expect: h.kind === "created" && o.gain_t ? `about ${Math.round(o.gain_t)} t FFB a year` : "",
      file: h.kind === "status" && h.v === "done" && o.proof && o.proof.photo ? "photo on the work order" : "",
    }));
  }

  /* Everything that happened on a block: change log entries and work order history, newest first. */
  function timeline(block) {
    return [...list(block).map((e) => ({ ...e, source: "log" })), ...orderEvents(block)].sort(newest);
  }

  function toRows(entries) {
    return entries.map((e) => ({ block: e.block, date: e.date, type: typeLabel(e.type), what: e.what, by: e.by, expected_effect: e.expect,
      attachment: e.file, yield_when_logged: e.baseline ?? "", saved_at: e.at }));
  }

  /* ---------- Screens (React, the same style as app.js) ---------- */
  const R = window.React;
  let Form = null, Timeline = null, useLogVersion = () => 0;
  if (R && window.htm) {
    const { useState, useEffect } = R;
    const html = htm.bind(R.createElement);

    useLogVersion = function () {  // re-draw when the log changes, here or in another tab
      const [v, setV] = useState(0);
      useEffect(() => {
        const f = () => setV((x) => x + 1);
        const s = (e) => { if (!e.key || e.key === KEY || e.key === ORDERS_KEY) f(); };
        addEventListener("py-log", f); addEventListener("storage", s);
        return () => { removeEventListener("py-log", f); removeEventListener("storage", s); };
      }, []);
      return v;
    };

    /* The report form on the block page. */
    Form = function ({ block, by, baseline, onSaved, toast }) {
      const blank = { date: today(), type: "fertilizer", what: "", expect: "", file: "" };
      const [f, setF] = useState(blank);
      const [err, setErr] = useState("");
      const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
      function save(e) {
        e.preventDefault();
        try {
          const saved = add({ ...f, block, by, baseline });
          setF(blank); setErr("");
          if (toast) toast(`Logged on ${block}: ${typeLabel(saved.type).toLowerCase()}`);
          if (onSaved) onSaved(saved);
        } catch (x) { setErr(x.message); }
      }
      return html`<form class="log-form" onSubmit=${save}>
        <div class="log-grid">
          <div class="field"><label>Date</label><input type="date" value=${f.date} max=${today()} onInput=${set("date")} required /></div>
          <div class="field"><label>Type</label><select value=${f.type} onChange=${set("type")}>${TYPES.map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}</select></div>
        </div>
        <div class="field"><label>What was done</label><textarea rows="2" maxLength="500" placeholder="e.g. Applied 2 t/ha dolomite on the whole block" value=${f.what} onInput=${set("what")}></textarea></div>
        <div class="field"><label>Expected effect</label><input type="text" maxLength="200" placeholder="e.g. pH up to 4.8; +1 t/ha in 2 cycles" value=${f.expect} onInput=${set("expect")} /></div>
        <div class="row" style=${{ marginBottom: 10 }}>
          <label class="btn sm">📎 ${f.file ? "Change file" : "Attach a file"}<input type="file" hidden onChange=${(e) => setF((x) => ({ ...x, file: fileName(e.target.files && e.target.files[0]) }))} /></label>
          ${f.file && html`<span class="small muted">${f.file} <button type="button" class="linkish" onClick=${() => setF((x) => ({ ...x, file: "" }))}>remove</button></span>`}
          <span class="small muted">Only the file name is kept in this demo.</span>
        </div>
        ${err && html`<div class="notice" style=${{ marginBottom: 10 }}>${err}</div>`}
        <div class="row"><button class="btn primary" type="submit">＋ Add to the change log</button><span class="small muted">Logged by ${by || "you"}${baseline != null ? ` · yield now ${baseline.toFixed(1)} t/ha/yr, kept to check the effect later` : ""}</span></div>
      </form>`;
    };

    /* The block's timeline: change log entries and work order history. */
    Timeline = function ({ block, limit = 50, onRemove }) {
      useLogVersion();
      const items = timeline(block);
      if (!items.length) return html`<p class="muted small">Nothing recorded on this block yet. Add the first change above.</p>`;
      return html`<ol class="timeline">${items.slice(0, limit).map((e) => html`<li key=${e.id} class=${"tl " + e.source}>
        <span class="tl-ico" title=${typeLabel(e.type)}>${TYPE_ICON[e.type] || "📝"}</span>
        <div class="tl-body"><div class="small"><b>${typeLabel(e.type)}</b> <span class="muted">· ${new Date(e.date + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}${e.by ? " · " + e.by : ""}</span></div>
          <div>${e.what}</div>
          ${(e.expect || e.file || e.baseline != null) && html`<div class="small muted">${[e.expect && "Expected: " + e.expect, e.baseline != null && `yield when logged ${e.baseline.toFixed(1)} t/ha/yr`, e.file && "📎 " + e.file].filter(Boolean).join(" · ")}</div>`}
        </div>
        ${e.source === "log" && html`<button class="btn sm" title="Remove this entry" aria-label="Remove this entry" onClick=${() => { if (confirm("Remove this entry from the change log?")) { remove(e.id); if (onRemove) onRemove(e); } }}>✕</button>`}
      </li>`)}</ol>`;
    };
  }

  window.PYLOG = { TYPES, TYPE_ICON, typeLabel, add, list, timeline, remove, clear, toRows, Form, Timeline, useLogVersion };
})();
