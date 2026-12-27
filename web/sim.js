/* Browser-only multi-factor simulator. */
(function () {
  let data = null;

  function interpolate(curve, value) {
    if (!curve || !curve.length) return 0;
    if (value <= curve[0][0]) return curve[0][1];
    if (value >= curve[curve.length - 1][0]) return curve[curve.length - 1][1];
    for (let i = 1; i < curve.length; i++) {
      if (value <= curve[i][0]) {
        const a = curve[i - 1], b = curve[i];
        const t = (value - a[0]) / (b[0] - a[0] || 1);
        return a[1] + (b[1] - a[1]) * t;
      }
    }
    return 0;
  }

  async function init(appData) {
    if (appData) data = appData;
    if (!data) {
      try { data = await fetch("data/app.json?v=13", { cache: "no-cache" }).then((r) => r.json()); } catch (_) {}
    }
  }

  function aliases() {
    return {
      ph: "soil_ph", "pH": "soil_ph", soil_ph: "soil_ph",
      drainage: "drainage_maintenance_score_1_5", drains: "drainage_maintenance_score_1_5",
      flooding: "flooding_days", flooding_days: "flooding_days",
      leaf_k: "leaf_k_pct", potassium: "leaf_k_pct", leaf_k_pct: "leaf_k_pct",
      fertilizer: "fertilizer_total_kg_ha", fertilizer_total_kg_ha: "fertilizer_total_kg_ha",
      moisture: "soil_moisture_pct", soil_moisture_pct: "soil_moisture_pct",
    };
  }

  function simulate(blockId, changes) {
    if (!data) return null;
    const block = data.blocks.find((b) => b.id === blockId);
    if (!block) return null;
    const curves = (data.sim && data.sim.curves) || {};
    const map = aliases();
    let gainHa = 0;

    Object.entries(changes || {}).forEach(([key, value]) => {
      const factor = map[key] || key;
      const curve = curves[factor];
      if (!curve) return;
      const current = block.signals && block.signals[factor] != null
        ? Number(block.signals[factor])
        : (factor === "soil_ph" ? 5.0 : factor === "drainage_maintenance_score_1_5" ? 3 : 0);
      gainHa += interpolate(curve, Number(value)) - interpolate(curve, current);
    });

    if (Object.prototype.hasOwnProperty.call(changes || {}, "flooding_days") ||
        Object.prototype.hasOwnProperty.call(changes || {}, "flooding")) {
      gainHa = Math.min(gainHa, 0);
    }
    const before = Number(block.yield);
    const after = before + gainHa;
    const gainT = gainHa * Number(block.area || 0);
    const gainRm = gainT * Number(data.meta.price || 930);
    return {before: +before.toFixed(2), after: +after.toFixed(2),
            gain_t: +gainT.toFixed(2), gain_rm: Math.round(gainRm)};
  }

  function answer(q) {
    if (!data) return null;
    const id = (q.match(/EST\d{3}-D\d{2}-B\d{2}/i) || [])[0];
    if (!id) return null;
    const blockId = id.toUpperCase();
    const changes = {};
    const ph = q.match(/(?:soil\s*)?pH\s*(?:is|=|to|of)?\s*(3(?:\.\d)?|4(?:\.\d)?|5(?:\.\d)?|6(?:\.0)?)/i);
    if (ph) changes.ph = Number(ph[1]);
    if (/drain(?:s|age)?[^.]*\b(?:fixed|improved|good|5)\b/i.test(q)) changes.drainage = 5;
    const flood = q.match(/flood(?:ing)?(?:\s+days)?\s*(?:is|=|to)?\s*(\d+(?:\.\d)?)/i);
    if (flood) changes.flooding = Number(flood[1]);
    const k = q.match(/leaf\s*K(?:\s*is|=|to)?\s*(\d+(?:\.\d)?)/i);
    if (k) changes.leaf_k = Number(k[1]);
    const fertilizer = q.match(/fertiliz(?:er|e)[^0-9]*(\d+(?:\.\d)?)/i);
    if (fertilizer) changes.fertilizer = Number(fertilizer[1]);
    if (!Object.keys(changes).length) return null;

    const result = simulate(blockId, changes);
    if (!result) return `I could not find block ${blockId}.`;
    const sign = result.after - result.before >= 0 ? "+" : "";
    return `Yield ${result.before.toFixed(1)} to ${result.after.toFixed(1)} t/ha/yr (${sign}${(result.after - result.before).toFixed(1)}), about RM ${result.gain_rm.toLocaleString("en-MY")} per year. Simple additive response-curve approximation; synthetic sample data.`;
  }

  function page(blockId) {
    if (!data) return null;
    const block = data.blocks.find((b) => b.id === blockId) || data.blocks[0];
    if (!block) return null;
    return {id: block.id, block, curves: (data.sim && data.sim.curves) || {}, note: "Simple additive response-curve approximation; synthetic sample data."};
  }

  function mini(block) {
    if (!data || !block) return "";
    return `Simulation preview · synthetic sample · ${block.id}: ${block.yield != null ? block.yield.toFixed(1) : "–"} t/ha/yr now`;
  }

  async function renderPage() {
    if (location.hash.replace(/^#\/?/, "") !== "simulate") return;
    await init();
    if (!data) return;
    const root = document.getElementById("root");
    if (!root) return;
    const view = page();
    const block = view.block;
    const sliders = [
      ["ph", "Soil pH", 3.4, 6.0, .1, block.signals && block.signals.soil_ph != null ? block.signals.soil_ph : 5.0],
      ["drainage", "Drainage score", 1, 5, 1, block.signals && block.signals.drainage_maintenance_score_1_5 != null ? block.signals.drainage_maintenance_score_1_5 : 3],
      ["flooding", "Flooding days", 0, 30, 1, block.signals && block.signals.flooding_days != null ? block.signals.flooding_days : 0],
      ["leaf_k", "Leaf K (%)", .6, 1.6, .01, block.signals && block.signals.leaf_k_pct != null ? block.signals.leaf_k_pct : 1.0],
      ["fertilizer", "Fertilizer kg/ha", 0, 500, 10, block.signals && block.signals.fertilizer_total_kg_ha != null ? block.signals.fertilizer_total_kg_ha : 200],
    ];
    const controls = sliders.map((s) => `<label><b>${s[1]}</b><input id="sim-${s[0]}" type="range" min="${s[2]}" max="${s[3]}" step="${s[4]}" value="${s[5]}"><output id="sim-out-${s[0]}">${Number(s[5]).toFixed(s[4] < 1 ? 1 : 0)}</output></label>`).join("");
    root.innerHTML = `<div style="max-width:900px;margin:24px auto;padding:16px;font-family:Inter,Arial"><div><span>Synthetic sample data</span><h1>Multi-factor simulator</h1><p>Simple additive response-curve approximation; not a guarantee.</p></div><label><b>Block</b> <select id="sim-block">${data.blocks.map((b) => `<option ${b.id === block.id ? "selected" : ""}>${b.id}</option>`).join("")}</select></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px"><div>${controls}</div><div><h2>Yield</h2><div id="sim-before"></div><div id="sim-after"></div><h2 id="sim-rm"></h2></div></div></div>`;

    const update = () => {
      const selected = document.getElementById("sim-block").value;
      const chosen = {};
      sliders.forEach((s) => { const el = document.getElementById("sim-" + s[0]); chosen[s[0]] = Number(el.value); document.getElementById("sim-out-" + s[0]).textContent = Number(el.value).toFixed(s[4] < 1 ? 1 : 0); });
      const r = simulate(selected, chosen);
      if (!r) return;
      document.getElementById("sim-before").textContent = `Before: ${r.before.toFixed(1)} t/ha/yr`;
      document.getElementById("sim-after").textContent = `After: ${r.after.toFixed(1)} t/ha/yr (gain ${r.after >= r.before ? "+" : ""}${(r.after-r.before).toFixed(1)})`;
      document.getElementById("sim-rm").textContent = `RM gain: RM ${r.gain_rm.toLocaleString("en-MY")}/yr`;
    };
    root.querySelectorAll("input[type=range],select").forEach((el) => el.addEventListener("input", update));
    update();
  }

  window.PYSIM = {init, simulate, answer, page, mini, renderPage};
  addEventListener("hashchange", renderPage);
  if (document.readyState !== "loading") renderPage(); else addEventListener("DOMContentLoaded", renderPage);
})();
