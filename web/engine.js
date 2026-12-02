/* PalmYield engine: data, insights, built-in answers and the AI connection. No UI code here. */
(function () {
  const LEVERS = {
    harvest_round: { issue: "Long harvest round", short: "Harvest round" },
    road_access: { issue: "Poor road access", short: "Road access" },
    drain_upkeep: { issue: "Drains poorly kept", short: "Drain upkeep" },
    flooding: { issue: "Flooding", short: "Flooding" },
    leaf_k: { issue: "Low leaf K", short: "Leaf potassium" },
    leaf_mg: { issue: "Low leaf Mg", short: "Leaf magnesium" },
    ganoderma: { issue: "Ganoderma", short: "Ganoderma" },
    bagworm: { issue: "Bagworm", short: "Bagworm" },
    missing_palms: { issue: "Missing palms", short: "Missing palms" },
    weeds: { issue: "Weed competition", short: "Weeds" },
  };

  const fmt = {
    n: (x, d = 0) => (x == null || isNaN(x) ? "–" : Number(x).toLocaleString("en-MY", { minimumFractionDigits: d, maximumFractionDigits: d })),
    rm: (x) => {
      if (x == null || isNaN(x)) return "–";
      const a = Math.abs(x);
      if (a >= 1e6) return "RM " + (x / 1e6).toFixed(a >= 1e7 ? 1 : 2) + "m";
      if (a >= 1e4) return "RM " + Math.round(x / 1e3).toLocaleString("en-MY") + "k";
      return "RM " + Math.round(x).toLocaleString("en-MY");
    },
    signed: (x, d = 2) => (x == null ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(d)),
  };

  const wavg = (rows, key) => {
    let s = 0, a = 0;
    for (const r of rows) if (r[key] != null) { s += r[key] * r.area; a += r.area; }
    return a ? s / a : NaN;
  };
  const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);

  function leverAction(D, lever) {
    const l = D.levers.find((x) => x.lever === lever);
    return l ? l.action : "";
  }

  /* Everything a page needs for the blocks in scope. */
  function scope(D, estate, price) {
    if (window.PYOPT) { PYOPT.D = D; PYOPT.price = price; }  // so PYOPT.card(block) works with one argument
    const blocks = estate ? D.blocks.filter((b) => b.estate === estate) : D.blocks;
    const totalT = sum(blocks, (b) => (b.all_levers || 0) * b.area);
    const leverT = Object.keys(LEVERS).map((k) => ({
      lever: k, ...LEVERS[k], action: leverAction(D, k),
      blocks: blocks.filter((b) => (b.levers[k] || 0) >= 0.1).length,  // same rule as the pipeline's lever summary
      t: sum(blocks, (b) => (b.levers[k] || 0) * b.area),
    })).filter((x) => x.t > 0.5).sort((a, b) => b.t - a.t);
    const estates = [...new Set(blocks.map((b) => b.estate))].map((e) => {
      const rows = blocks.filter((b) => b.estate === e);
      return {
        estate: e, region: rows[0].region, blocks: rows.length, area: sum(rows, (b) => b.area),
        yield: wavg(rows, "yield"), vs_peers: wavg(rows, "vs_peers_all"), fc_vs_peers: wavg(rows, "fc_vs_peers"),
        high: rows.filter((b) => b.risk === "High").length, gain_t: sum(rows, (b) => (b.all_levers || 0) * b.area),
      };
    }).sort((a, b) => a.vs_peers - b.vs_peers);
    const ranked = [...blocks].sort((a, b) => a.rank - b.rank);
    const warnings = blocks.filter((b) => b.risk === "High")
      .map((b) => ({ ...b, drop: b.fc - b.yield })).sort((a, b) => a.fc_vs_peers - b.fc_vs_peers);
    return {
      blocks, ranked, estates, leverT, warnings, price,
      totalT, totalRM: totalT * price,
      yield: wavg(blocks, "yield"), peer: wavg(blocks, "peer"), vs_peers: wavg(blocks, "vs_peers"),
      fc: wavg(blocks, "fc"), high: blocks.filter((b) => b.risk === "High").length,
      area: sum(blocks, (b) => b.area),
    };
  }

  /* The management briefing: problem, why, action, expected outcome. */
  function briefing(D, S) {
    const behind = S.blocks.filter((b) => b.vs_peers < -2);
    const worst = S.estates[0];
    const [l1, l2] = S.leverT;
    const top = S.ranked.slice(0, Math.max(10, Math.round(S.blocks.length * 0.1)));
    const topT = sum(top, (b) => b.gain_t || 0);
    const allT = sum(S.blocks, (b) => b.gain_t || 0);
    const next = nextCycleLabel(D);
    return [
      { kind: "problem", title: "The problem", head: `${behind.length} blocks are more than 2 t/ha/yr behind their age peers`,
        body: `Yield is lost block by block, not estate by estate. ${worst ? `${worst.estate} lags most (${fmt.signed(worst.vs_peers)} t/ha/yr vs age peers).` : ""} ${S.high} blocks are forecast high risk for ${next}.` },
      { kind: "why", title: "Why it happens", head: l1 ? `${l1.issue} is the biggest controllable cause` : "No controllable cause found",
        body: l1 ? `It holds back ${l1.blocks} blocks, worth ${fmt.n(l1.t)} t FFB a year.${l2 ? ` Next: ${l2.issue.toLowerCase()} (${fmt.n(l2.t)} t).` : ""} Palm age explains most of the rest and cannot be changed.` : "" },
      { kind: "action", title: "What to do first", head: `Start with the top ${top.length} blocks on the action plan`,
        body: `They hold ${allT ? Math.round((topT / allT) * 100) : 0}% of the value. First: ${top[0] ? `${top[0].action.toLowerCase()} in ${top[0].id}` : "–"}.` },
      { kind: "outcome", title: "Expected outcome", head: `${fmt.rm(topT * S.price)} a year from the top ${top.length} blocks`,
        body: `${fmt.n(topT)} t extra FFB a year at RM ${fmt.n(S.price)}/t. Fixing every controllable issue is worth ${fmt.rm(S.totalRM)} a year, before costs.` },
    ];
  }

  function nextCycleLabel(D) {
    const last = D.meta.cycle_dates[D.meta.cycle_dates.length - 1];
    const d = new Date(last); d.setDate(d.getDate() + 13);
    return "the next harvest cycle (to about " + d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) + ")";
  }

  /* What-if: gain from fixing the chosen levers, capped by the model's all-levers gain. */
  function simulate(blocks, chosen, price) {
    let t = 0;
    const by = {};
    for (const b of blocks) {
      let g = 0;
      for (const k of chosen) { const v = b.levers[k] || 0; g += v; by[k] = (by[k] || 0) + v * b.area; }
      g = Math.min(g, b.all_levers || g);
      t += g * b.area;
    }
    const area = sum(blocks, (b) => b.area);
    return { t, rm: t * price, per_ha: area ? t / area : 0, by };
  }

  /* ---------- Ask the data: built-in answers (Option A, and the fallback in B) ---------- */
  const SUGGESTED = [
    "Which estate needs the most attention?",
    "Which blocks will under-perform next cycle?",
    "What should we fix first, and what is it worth?",
    "Tell me about EST005-D08-B01",
    "Is fertilizer working?",
    "How accurate is the forecast?",
  ];

  /* Practical steps for each controllable issue (general good practice; confirm locally). */
  const HOW = {
    road_access: { words: ["road", "path"], steps: ["Grade and resurface field roads and harvesting paths; repair culverts", "Start with paths serving blocks that also have long harvest rounds", "Check access again after the wet season"] },
    flooding: { words: ["flood", "water gate", "waterlog"], steps: ["Install or repair water gates and outlets", "Clear blocked outlets before the wet season", "On peat, keep the water table at about 50–75 cm"] },
    ganoderma: { words: ["ganoderma", "basal stem rot"], steps: ["Census the block and mark infected palms", "Remove and destroy infected palms and boles; isolate with trenches", "Replant carefully and re-check every cycle"] },
    missing_palms: { words: ["missing", "supply"], steps: ["Supply-plant vacant points with good seedlings of the same genetic line", "Protect young palms from rats and weeds", "Record survival at the next census"] },
    harvest_round: { words: ["harvest round", "round", "interval"], steps: ["Bring the round to 10 days or less (good practice is 7 to 10)", "Rebalance harvest teams across divisions", "Check that ripe bunches reach the road the same day"] },
    bagworm: { words: ["bagworm"], steps: ["Census bagworm to find hotspots", "Use biological control first; targeted treatment only where heavy", "Re-census after treatment"] },
    weeds: { words: ["weed"], steps: ["Circle-weed and path-weed", "Bring weed cover under 15%"] },
    drain_upkeep: { words: ["drain"], steps: ["Clear and deepen drains", "Check outlets before the wet season"] },
    leaf_k: { words: ["potassium", "leaf k", "mop"], steps: ["Raise potassium (MOP) in the next fertilizer round", "Check timing and drainage first if leaf K stays low despite fertilizer", "Re-sample leaf 17"] },
    leaf_mg: { words: ["magnesium", "leaf mg", "kieserite"], steps: ["Apply kieserite for magnesium", "Re-sample leaf 17"] },
  };

  const has = (q, ...words) => words.some((w) => new RegExp("\\b" + w, "i").test(q));

  /* ---------- Field conditions vs yield (soil pH, rainfall, moisture...), measured in the client's own data ---------- */
  const REL_TOPICS = [
    [/\bph\b|acid|\blim(e|ing)\b|dolomite|alumin/i, ["soil_ph"], "soil_ph"],
    [/rain|drought|\bdry\b|water deficit|deficit|weather|climate|el ni/i, ["rainfall_prior_90d_mm", "water_deficit_prior_90d_mm", "rainfall_cycle_mm"], "rainfall"],
    [/moist|waterlog|flood|water table|\bwet\b/i, ["soil_moisture_pct", "flooding_days"], "waterlogging"],
    [/peat|organic carbon/i, ["soil_organic_carbon_pct", "soil_ph"], "waterlogging"],
    [/how much fertili|fertili[sz]er (amount|rate|applied|dose)/i, ["fertilizer_total_kg_ha", "leaf_k_pct", "leaf_mg_pct"], "leaf_nutrients"],
  ];
  const LAG_WORDS = /\blag|\bago\b|earlier|previous|past cycle|before|months later|later cycle|next cycle|predict|forecast|cycles? (before|back)/i;

  function relTopic(q) {
    const t = REL_TOPICS.find(([re]) => re.test(q));
    return t ? { keys: t[1], note: t[2] } : null;
  }
  const relOf = (D, k) => (D.relations || []).find((r) => r.key === k);
  const rng = (r, x) => (r.unit === "pH" ? `pH ${fmt.n(x.lo, 1)}–${fmt.n(x.hi, 1)}` : `${fmt.n(x.lo, x.hi < 10 ? 2 : 0)}–${fmt.n(x.hi, x.hi < 10 ? 2 : 0)} ${r.unit}`);
  const relLine = (r) => `- **${r.label}:** best yield at **${rng(r, r.best)}** (${fmt.signed(r.best.gap)} t/ha/yr vs age peers, ${fmt.n(r.best.n)} block-cycles); weakest at **${rng(r, r.worst)}** (${fmt.signed(r.worst.gap)}). A gap of **${fmt.n(r.spread, 1)} t/ha/yr**.`;
  const inWorst = (S, r) => S.blocks.filter((b) => b.signals && b.signals[r.key] != null && b.signals[r.key] >= r.worst.lo && b.signals[r.key] <= r.worst.hi);

  function lagText(D) {
    const L = D.rain_lags || [];
    const days = D.cycle_days || 15;
    return `**Rainfall in earlier cycles:** each harvest cycle here is about ${days} days, so the ${D.meta.cycles} cycles cover only about ${Math.round((D.meta.cycles * days) / 30)} months. ` +
      `In that window, rainfall 1 to 3 cycles earlier shows no clear link with yield (correlation ${L.filter((l) => l.lag > 0).map((l) => fmt.n(l.rho, 2)).join(", ")}). That is expected: research links yield to rain about **10 to 24 months** before harvest. ` +
      `The 90-day rainfall and water-deficit measures above already look back before each harvest. To forecast from rain a year or more earlier, PalmYield needs **at least 2 years** of rainfall and yield history.`;
  }

  function relAnswer(D, S, q, t) {
    const rels = t.keys.map((k) => relOf(D, k)).filter(Boolean);
    if (!rels.length) return null;
    const main = rels[0];
    const bad = inWorst(S, main).sort((a, b) => a.vs_peers - b.vs_peers);
    const notes = [...new Map([...(window.PYK ? PYK.NOTES.filter((n) => n.id === t.note) : []), ...(window.PYK ? PYK.find(q) : [])].map((n) => [n.id, n])).values()]
      .filter((n) => n.id !== "rain_lag" || LAG_WORDS.test(q)).slice(0, 2);
    const lag = t.note === "rainfall" && LAG_WORDS.test(q);
    const head = main.key === "soil_ph"
      ? `**In your blocks, yield is best at ${rng(main, main.best)}.** Blocks with soil ${rng(main, main.worst)} yield ${fmt.n(Math.abs(main.worst.gap), 1)} t/ha/yr ${main.worst.gap < 0 ? "below" : "above"} their age peers.`
      : `**${main.label}: yield is best at ${rng(main, main.best)} and weakest at ${rng(main, main.worst)}** (a gap of ${fmt.n(main.spread, 1)} t/ha/yr against age peers).`;
    const parts = [head, "**Evidence from your data** (yield vs age peers, so palm age does not hide the effect):\n" + rels.map(relLine).join("\n")];
    if (bad.length) {
      const area = bad.reduce((s, b) => s + b.area, 0);
      parts.push(`**Blocks to check:** ${bad.length} blocks in view (${fmt.n(area)} ha) are in the weakest range now. Furthest behind: ` +
        bad.slice(0, 5).map((b) => `**${b.id}** (${main.unit === "pH" ? "pH " + fmt.n(b.signals[main.key], 1) : fmt.n(b.signals[main.key], 1) + " " + main.unit}, ${fmt.signed(b.vs_peers)} vs peers)`).join(", ") + ".");
    }
    if (lag) parts.push(lagText(D));
    for (const n of notes) parts.push(`**Why (agronomy reference):** ${n.text}\n\n**What to do:**\n` + n.steps.map((s) => `- ${s}`).join("\n"));
    const src = notes.flatMap((n) => PYK.cite(n));
    if (src.length) parts.push("**Sources:** " + [...new Set(src.map((s) => s.name))].join("; ") + ".");
    parts.push("Note: ranges come from the synthetic sample; confirm targets for your soils with your agronomist.");
    return { text: parts.join("\n\n"), chart: "rel_" + main.key };
  }

  function knowledgeAnswer(q) {
    const notes = window.PYK ? PYK.find(q) : [];
    if (!notes.length) return null;
    const n = notes[0];
    return { text: `**${n.title}** (general agronomy, not from your data)\n\n${n.text}\n\n**What to do:**\n` + n.steps.map((s) => `- ${s}`).join("\n") +
      `\n\n**Sources:** ${PYK.cite(n).map((s) => s.name).join("; ")}.`, chart: null };
  }

  /* ---------- Best conditions, best scenario, "why" and estate answers (Li Kai) ----------
     D.optimal comes from core/optimal.py: for each block, the max yield it could reach and the conditions that get it there. */
  const OPT_NOTE = { soil_ph: "soil_ph", soil_moisture_pct: "waterlogging", drainage_maintenance_score_1_5: "waterlogging", flooding_days: "waterlogging",
    leaf_n_pct: "leaf_nutrients", leaf_k_pct: "leaf_nutrients", leaf_mg_pct: "leaf_nutrients", fertilizer_total_kg_ha: "leaf_nutrients" };
  const OPT_STEPS = {
    soil_ph: { raise: ["Re-test soil pH, then lime (ground magnesium limestone or dolomite) at the rate the agronomist sets", "Apply lime away from the fertilizer round; re-test after 6 to 12 months"],
      lower: ["Stop liming this block and re-test soil pH next season"] },
    soil_moisture_pct: { lower: ["Clear and deepen field drains; fix outlets before the wet season"], raise: ["Keep soil cover and empty-fruit-bunch mulch to hold moisture"] },
    drainage_maintenance_score_1_5: { raise: ["Clear and deepen drains; inspect them every round"] },
    flooding_days: { lower: ["Install or repair water gates and outlets; clear blocked outlets before the wet season"] },
    leaf_n_pct: { raise: ["Check the nitrogen rate and timing in the next fertilizer round; re-sample leaf 17"] },
    leaf_k_pct: { raise: ["Raise potassium (MOP) in the next fertilizer round; re-sample leaf 17"] },
    leaf_mg_pct: { raise: ["Apply kieserite for magnesium; re-sample leaf 17"] },
    fertilizer_total_kg_ha: { raise: ["Make sure this block gets its full fertilizer round this cycle"] },
  };
  // model levers that measure the same thing as a condition: show only the larger of the two, never both
  const SAME = { flooding: "flooding_days", leaf_k: "leaf_k_pct", leaf_mg: "leaf_mg_pct", drain_upkeep: "drainage_maintenance_score_1_5" };
  const LEVER_SIG = { road_access: ["road_accessibility_score_1_5", (v) => `score ${fmt.n(v, 1)} of 5`], harvest_round: ["harvest_interval_days", (v) => `${fmt.n(v)}-day round`],
    flooding: ["flooding_days", (v) => `${fmt.n(v)} flooding days`], leaf_k: ["leaf_k_pct", (v) => `leaf K ${fmt.n(v, 2)}%`], leaf_mg: ["leaf_mg_pct", (v) => `leaf Mg ${fmt.n(v, 2)}%`],
    ganoderma: ["ganoderma_incidence_pct", (v) => `${fmt.n(v, 1)}% of palms`], bagworm: ["bagworm_incidence_pct", (v) => `${fmt.n(v, 1)}% incidence`],
    missing_palms: ["missing_palm_pct", (v) => `${fmt.n(v, 1)}% missing`], weeds: ["weed_cover_pct", (v) => `${fmt.n(v)}% weed cover`] };

  const optMeta = (D, k) => ((D.optimal && D.optimal.factors) || []).find((f) => f.key === k);
  const optVal = (f, v) => (f.unit === "pH" ? `pH ${fmt.n(v, 1)}` : f.unit === "1-5" ? `${fmt.n(v, 1)} of 5` : `${fmt.n(v, f.dec)} ${f.unit}`);
  const optTarget = (f) => (f.unit === "pH" ? `pH ${fmt.n(f.lo, 1)}–${fmt.n(f.hi, 1)}` : f.unit === "1-5" ? `${fmt.n(f.lo, 1)}–${fmt.n(f.hi, 1)} of 5` : `${fmt.n(f.lo, f.dec)}–${fmt.n(f.hi, f.dec)} ${f.unit}`);

  /* One block's best conditions, with labels: {now, max, factors: [{key, label, now, target, gain, gap, dir, ...}]} or null. */
  function optimal(D, b) {
    const o = D.optimal && D.optimal.blocks && D.optimal.blocks[b.id];
    if (!o) return null;
    const factors = o.f.map(([key, now, gain, gap]) => { const f = optMeta(D, key); return f && { ...f, now, gain, gap, dir: now < f.lo ? "raise" : "lower" }; }).filter(Boolean);
    return { now: o.now, max: o.max, factors };
  }

  const notesFor = (keys) => (window.PYK ? [...new Set(keys.map((k) => OPT_NOTE[k]).filter(Boolean))].map((id) => PYK.NOTES.find((n) => n.id === id)).filter(Boolean) : []);
  const sourcesLine = (notes) => { const s = [...new Set(notes.flatMap((n) => PYK.cite(n)).map((x) => x.name))]; return s.length ? `**Sources:** ${s.join("; ")}.` : ""; };

  /* 3.2: "What conditions give max yield for this block?" */
  function bestScenario(D, b, price) {
    const o = optimal(D, b);
    if (!o) return null;
    const rm = (t) => fmt.rm(t * b.area * price);
    const up = o.max - o.now;
    const parts = [`**Best scenario for ${b.id}** (${b.estate}, ${b.age_band}, ${fmt.n(b.area, 1)} ha): yield now **${fmt.n(o.now, 1)} t/ha/yr**; ` +
      (up >= 0.05 ? `with the conditions below it could reach about **${fmt.n(o.max, 1)} t/ha/yr** (+${fmt.n(up, 1)}), worth about **${rm(up)} a year**.` : "it is already at the level the best blocks of its age reach.")];
    if (o.factors.length) {
      parts.push("**Conditions to reach it**, biggest gain first (factor: now → target in your data, gain):\n" +
        o.factors.map((f, i) => `- **${i + 1}. ${f.label}:** ${optVal(f, f.now)} → **${optTarget(f)}** (${f.dir}), +${fmt.n(f.gain, 2)} t/ha/yr, about ${rm(f.gain)} a year`).join("\n"));
      parts.push("**Steps:**\n" + o.factors.slice(0, 3).flatMap((f) => (OPT_STEPS[f.key] || {})[f.dir] || []).map((s) => `- ${s}`).join("\n"));
    }
    const lev = Object.entries(b.levers).filter(([k]) => !SAME[k] || !o.factors.some((f) => f.key === SAME[k])).sort((x, y) => y[1] - x[1]).slice(0, 3);
    if (lev.length) parts.push("**Also from the yield model** (management fixes): " + lev.map(([k, v]) => `${LEVERS[k].issue.toLowerCase()} +${fmt.n(v, 2)} t/ha/yr`).join("; ") + `. Do first: ${b.action.toLowerCase()}.`);
    const notes = notesFor(o.factors.map((f) => f.key));
    if (notes.length) parts.push(sourcesLine(notes));
    parts.push("How this is worked out: each target is the range where yield vs age peers was best in your data. The gains overlap, so the total is capped at what the best 10% of blocks of the same age reach. Synthetic sample: confirm targets with your agronomist and prove on trial blocks.");
    return { text: parts.join("\n\n"), chart: "block", block: b.id, topic: "best" };
  }

  /* 3.3: "Why is this block low?": causes ranked by size, each against the best range in the data, plus recent changes. */
  function whyBlock(D, b, price) {
    const o = optimal(D, b);
    const causes = [];
    for (const f of (o ? o.factors : [])) {
      causes.push({ size: Math.abs(f.gap), text: `**${f.label} ${f.unit === "pH" ? fmt.n(f.now, 1) : optVal(f, f.now)}**, ${f.dir === "raise" ? "below" : "above"} the best range ${optTarget(f)} in your data: about ${fmt.signed(f.gap, 1)} t/ha/yr (${fmt.n(f.best_n)} block-cycles in the best range)`, key: f.key });
    }
    for (const [k, v] of Object.entries(b.levers)) {
      const dup = causes.find((c) => c.key === SAME[k]);
      if (dup && dup.size >= v) continue;
      if (dup) causes.splice(causes.indexOf(dup), 1);
      const sig = LEVER_SIG[k] && b.signals[LEVER_SIG[k][0]] != null ? ` (${LEVER_SIG[k][1](b.signals[LEVER_SIG[k][0]])})` : "";
      causes.push({ size: v, text: `**${LEVERS[k].issue}**${sig}: about −${fmt.n(v, 1)} t/ha/yr (yield model, checked on blocks it never saw)`, key: k });
    }
    causes.sort((x, y) => y.size - x.size);
    const low = b.vs_peers < 0;
    const parts = [`**${low ? `Why ${b.id} is low` : `${b.id} is not low`}:** ${fmt.n(b.yield, 1)} t/ha/yr, **${fmt.signed(b.vs_peers, 1)}** against palms of the same age (${fmt.n(b.peer, 1)}).` +
      (causes.length ? ` ${low ? "Causes" : "Still, it could gain from these"}, largest first:` : " No controllable cause stands out; its yield follows its age.")];
    if (causes.length) parts.push(causes.slice(0, 6).map((c) => `- ${c.text}`).join("\n"));
    const fw = D.forecast_why && D.forecast_why[b.id];
    if (fw && fw.length) parts.push("**What drives next cycle's forecast:** " + fw.slice(0, 3).map((x) => `${x.factor.replace(/_/g, " ")} ${fmt.signed(x.effect, 1)} t/ha/yr`).join("; ") + ".");
    const log = window.PYLOG && PYLOG.list ? PYLOG.list(b.id) || [] : [];
    if (log.length) parts.push("**Done recently on this block:** " + log.slice(0, 3).map((e) => `${e.date} ${e.type}${e.what ? ": " + e.what : ""}`).join("; ") + ". Check the effect over the next 2 to 3 cycles.");
    if (o && o.max - o.now >= 0.05) parts.push(`**Do first:** ${b.action}. Fixing all of these could lift it to about ${fmt.n(o.max, 1)} t/ha/yr (${fmt.rm((o.max - o.now) * b.area * price)} a year).`);
    else parts.push(`**Do first:** ${b.action}.`);
    parts.push("Proof: every range comes from your own block-cycles, compared with palms of the same age. Synthetic sample: confirm in the field.");
    return { text: parts.join("\n\n"), chart: "block", block: b.id, topic: "why" };
  }

  /* "Solution per estate": causes, condition gaps, best scenario and a short plan. */
  function estateAnswer(D, S, name, price) {
    const E = scope(D, name, price);
    const e = E.estates[0];
    if (!e) return null;
    const conds = {};
    let now = 0, max = 0, area = 0;
    for (const b of E.blocks) {
      const o = optimal(D, b);
      if (!o) continue;
      now += o.now * b.area; max += o.max * b.area; area += b.area;
      for (const f of o.factors) { const c = conds[f.key] || (conds[f.key] = { f, blocks: 0, t: 0 }); c.blocks++; c.t += f.gain * b.area; }
    }
    const cs = Object.values(conds).sort((x, y) => y.t - x.t).slice(0, 3);
    const top = [...E.blocks].sort((a, b) => a.rank - b.rank).slice(0, 3);
    const parts = [`**${e.estate}** (${e.region}): ${e.blocks} blocks, ${fmt.n(e.area)} ha, average yield ${fmt.n(e.yield, 1)} t/ha/yr, **${fmt.signed(e.vs_peers)}** vs age peers. ${e.high} blocks are high risk next cycle.`];
    if (E.leverT.length) parts.push("**Main management causes** (t FFB a year if fixed):\n" + E.leverT.slice(0, 3).map((l) => `- **${l.issue}:** ${fmt.n(l.t)} t (${fmt.rm(l.t * price)}), ${l.blocks} blocks. ${l.action}`).join("\n"));
    if (cs.length) parts.push("**Field conditions outside the best range:**\n" + cs.map((c) => `- **${c.f.label}:** ${c.blocks} blocks outside ${optTarget(c.f)}, about ${fmt.n(c.t)} t a year`).join("\n"));
    if (area) parts.push(`**Best scenario:** from ${fmt.n(now / area, 1)} to about **${fmt.n(max / area, 1)} t/ha/yr** across the estate, about ${fmt.n(max - now)} t FFB (${fmt.rm((max - now) * price)}) a year, capped at what the best blocks of each age reach.`);
    const plan = [E.leverT[0] && `${E.leverT[0].action} on the ${E.leverT[0].blocks} blocks it affects`, cs[0] && `${(OPT_STEPS[cs[0].f.key] || {})[cs[0].f.key === "soil_ph" ? "raise" : Object.keys(OPT_STEPS[cs[0].f.key] || {})[0]]?.[0] || "Fix " + cs[0].f.label.toLowerCase()} (${cs[0].blocks} blocks)`,
      top[0] && `Start with ${top.map((b) => b.id).join(", ")}`].filter(Boolean);
    parts.push("**Plan for this estate:**\n" + plan.map((p, i) => `- ${i + 1}. ${p}`).join("\n"));
    return { text: parts.join("\n\n"), chart: "top_blocks", topic: "estate", estate: e.estate };
  }

  /* Best conditions across all blocks in view. */
  function bestOverall(D, S) {
    const fs = (D.optimal && D.optimal.factors) || [];
    if (!fs.length) return null;
    const rows = S.blocks.map((b) => ({ b, o: optimal(D, b) })).filter((x) => x.o).map((x) => ({ ...x, up: x.o.max - x.o.now })).sort((a, b) => b.up * b.b.area - a.up * a.b.area);
    const t = rows.reduce((s, x) => s + x.up * x.b.area, 0);
    return { text: `**Best conditions in your data** (the range where yield vs age peers was highest):\n` +
      fs.map((f) => `- **${f.label}:** ${optTarget(f)} (${fmt.signed(f.best_gap)} t/ha/yr vs age peers, ${fmt.n(f.best_n)} block-cycles)`).join("\n") +
      `\n\nBringing every block in view to its best conditions is worth up to about **${fmt.n(t)} t FFB (${fmt.rm(t * S.price)}) a year**, capped at what the best blocks of each age reach. This is the upper bound; the action plan's ${fmt.rm(S.totalRM)} counts only the management fixes the yield model confirms. Furthest below their max:\n` +
      rows.slice(0, 5).map((x) => `- **${x.b.id}** (${x.b.estate.replace(" Estate", "")}): ${fmt.n(x.o.now, 1)} → ${fmt.n(x.o.max, 1)} t/ha/yr`).join("\n") +
      "\n\nAsk about one block for its own targets, e.g. *What conditions give max yield for " + (rows[0] ? rows[0].b.id : "EST001-D01-B01") + "?*", chart: "rel_soil_ph", topic: "best" };
  }

  /* "Which blocks lose the most money?" */
  function lostMoney(D, S) {
    const top = [...S.blocks].sort((a, b) => (b.all_levers || 0) * b.area - (a.all_levers || 0) * a.area).slice(0, 8);
    return { text: `**These blocks lose the most money** (yield the model says is recoverable, at RM ${fmt.n(S.price)}/t):\n` +
      top.map((b) => `- **${b.id}** (${b.estate.replace(" Estate", "")}, ${fmt.n(b.area)} ha): about **${fmt.rm((b.all_levers || 0) * b.area * S.price)} a year**; ${b.issues || "no single cause"}. First: ${b.action.toLowerCase()}`).join("\n") +
      `\n\nAcross all blocks in view, ${fmt.rm(S.totalRM)} a year is at stake, before costs.`, chart: "top_blocks", topic: "money" };
  }

  /* "Why did yield drop this cycle?" from each block's yield history. */
  function cycleDrop(D, S) {
    const bs = S.blocks.filter((b) => b.history && b.history.length >= 2);
    if (!bs.length) return null;
    const ch = (b) => b.history[b.history.length - 1] - b.history[b.history.length - 2];
    const avg = wavg(bs.map((b) => ({ ...b, d: ch(b) })), "d");
    const down = bs.filter((b) => ch(b) <= -2);
    const ests = [...new Set(bs.map((b) => b.estate))].map((e) => { const r = bs.filter((b) => b.estate === e); return { e, d: wavg(r.map((b) => ({ ...b, d: ch(b) })), "d") }; }).sort((a, b) => a.d - b.d);
    // a cause counts only if it is more common among the blocks that dropped than among all blocks
    const share = (rows, k) => rows.filter((b) => (b.levers[k] || 0) >= 0.1).length / Math.max(1, rows.length);
    const common = down.length ? Object.keys(LEVERS).map((k) => [k, share(down, k), share(bs, k)]).filter(([, d, a]) => d - a >= 0.1).sort((x, y) => (y[1] - y[2]) - (x[1] - x[2])).slice(0, 3) : [];
    const n = D.meta.cycle_dates.length;
    return { text: `**Latest cycle vs the one before** (${D.meta.cycle_dates[n - 2]} → ${D.meta.cycle_dates[n - 1]}): average yield ${avg < 0 ? "fell" : "rose"} **${fmt.signed(avg, 2)} t/ha/yr**. ` +
      `${down.length} blocks dropped by 2 t/ha/yr or more.\n\n**Where:** ${ests.slice(0, 3).map((x) => `${x.e.replace(" Estate", "")} ${fmt.signed(x.d, 1)}`).join(", ")}.` +
      (down.length ? (common.length ? `\n\n**More common in the blocks that dropped than elsewhere:** ${common.map(([k, d, a]) => `${LEVERS[k].issue.toLowerCase()} (${Math.round(d * 100)}% of them vs ${Math.round(a * 100)}% of all blocks)`).join(", ")}.`
        : "\n\n**No single cause stands out:** the blocks that dropped have the same issues as the rest, so most of the change is normal cycle-to-cycle variation.") : "") +
      (down.length ? `\n\nBiggest drops: ${down.sort((a, b) => ch(a) - ch(b)).slice(0, 4).map((b) => `**${b.id}** ${fmt.signed(ch(b), 1)}`).join(", ")}. Ask *Why is ${down[0].id} low?* for the causes.` : "") +
      `\n\nNote: harvest cycles here are about ${D.cycle_days || 15} days, so part of any change is normal cycle-to-cycle variation; the data does not yet cover a full year to separate seasonality.`, chart: "estates", topic: "drop" };
  }

  /* Fallback for "What if pH is 5.0 and drains are fixed in EST…?" until Jing Ying's simulator (window.PYSIM) is loaded. */
  const WHATIF = [
    [/\bph\b|lime|liming/i, "soil_ph", null], [/drain/i, "drainage_maintenance_score_1_5", "drain_upkeep"], [/flood|water gate/i, "flooding_days", "flooding"],
    [/potassium|leaf k\b|\bmop\b/i, "leaf_k_pct", "leaf_k"], [/magnesium|leaf mg|kieserite/i, "leaf_mg_pct", "leaf_mg"], [/nitrogen|leaf n\b/i, "leaf_n_pct", null],
    [/fertili/i, "fertilizer_total_kg_ha", null], [/moist|wet/i, "soil_moisture_pct", null], [/road|path/i, null, "road_access"],
    [/harvest round|round|interval/i, null, "harvest_round"], [/ganoderma/i, null, "ganoderma"], [/bagworm/i, null, "bagworm"], [/weed/i, null, "weeds"], [/missing|supply/i, null, "missing_palms"],
  ];
  function whatIf(D, S, q, b) {
    const o = optimal(D, b);
    const picked = WHATIF.filter(([re]) => re.test(q));
    if (!picked.length) return null;
    let gain = 0; const lines = [];
    for (const [, fk, lk] of picked) {
      const f = o && fk && o.factors.find((x) => x.key === fk);
      const lv = lk ? b.levers[lk] || 0 : 0;
      let g = 0, how = "";
      const ph = fk === "soil_ph" && q.match(/ph\D{0,12}(\d(?:\.\d+)?)/i);
      const rel = ph && (D.relations || []).find((r) => r.key === "soil_ph");
      if (rel && b.signals.soil_ph != null) {  // a pH value was given: compare the yield in its range with the block's range now
        const at = (v) => rel.bins.find((x) => v >= x.lo && v <= x.hi) || rel.bins.reduce((a, x) => (Math.abs((x.lo + x.hi) / 2 - v) < Math.abs((a.lo + a.hi) / 2 - v) ? x : a));
        g = Math.max(0, at(+ph[1]).gap - at(b.signals.soil_ph).gap); how = `soil pH ${fmt.n(b.signals.soil_ph, 1)} → ${ph[1]}`;
      } else if (f || lv) { g = Math.max(f ? f.gain : 0, lv); how = f ? `${f.label.toLowerCase()} ${optVal(f, f.now)} → ${optTarget(f)}` : LEVERS[lk].issue.toLowerCase() + " fixed"; }
      else how = `${fk ? (optMeta(D, fk) || { label: fk }).label.toLowerCase() : LEVERS[lk].issue.toLowerCase()}: already fine in this block, no gain`;
      gain += g; lines.push(how.endsWith("no gain") ? `- ${how}` : `- ${how}: +${fmt.n(g, 2)} t/ha/yr`);
    }
    const cap = o ? Math.max(0, o.max - o.now) : b.all_levers || gain;
    gain = Math.min(gain, cap);
    return { text: `**What if, for ${b.id}:** yield ${fmt.n(b.yield, 1)} → about **${fmt.n(b.yield + gain, 1)} t/ha/yr** (+${fmt.n(gain, 1)}), about **${fmt.rm(gain * b.area * S.price)} a year** on ${fmt.n(b.area, 1)} ha.\n\n` +
      lines.join("\n") + `\n\nThe separate effects are added, then capped at what the best blocks of this age reach (${fmt.n(o ? o.max : b.yield + gain, 1)} t/ha/yr), so nothing is counted twice. A simple estimate from your data; prove it on a trial block first.`,
      chart: "block", block: b.id, topic: "whatif" };
  }

  const findEstate = (D, q) => D.estates.find((e) => q.toLowerCase().includes(e.estate_name.toLowerCase().replace(" estate", "")));

  function answer(D, S, q) {
    const qid = (q.match(/EST\d{3}-D\d{2}-B\d{2}/i) || [])[0];
    const qb = qid && D.blocks.find((x) => x.id === qid.toUpperCase());
    if (qid && /what if|if we|suppose|simulat/i.test(q)) {
      const sim = window.PYSIM && PYSIM.answer ? PYSIM.answer(q) : null;  // Jing Ying's simulator, when it is loaded
      if (sim) return typeof sim === "string" ? { text: sim, chart: "block", block: qb && qb.id, topic: "whatif" } : sim;
      const w = qb && whatIf(D, S, q, qb);
      if (w) return w;
    }
    if (qb && /\bmax|best (condition|scenario|range)|optimal|optimum|ideal|potential|maximi|highest/i.test(q)) { const r = bestScenario(D, qb, S.price); if (r) return r; }
    if (qb && /\bwhy\b|\blow\b|reason|cause|behind|poor|under-?perform/i.test(q)) return whyBlock(D, qb, S.price);
    if (!qid && /\bmax(imum)? yield|best (condition|scenario)|optimal|optimum condition|ideal condition/i.test(q) && !findEstate(D, q)) { const r = bestOverall(D, S); if (r) return r; }
    if (!qid && has(q, "lose", "losing", "lost") && has(q, "money", "rm", "most", "value", "ringgit")) return lostMoney(D, S);
    if (!qid && has(q, "drop", "fell", "fall", "decline", "went down", "lower") && has(q, "this cycle", "last cycle", "latest cycle", "why did", "why has") && !has(q, "next")) { const r = cycleDrop(D, S); if (r) return r; }
    if (has(q, "brief", "summar", "overview", "this cycle", "needs me", "what needs", "headline", "good morning")) {
      const c = briefing(D, S);
      return { text: c.map((x) => `**${x.title}:** ${x.head}. ${x.body}`).join("\n\n"), chart: "levers" };
    }
    const id = (q.match(/EST\d{3}-D\d{2}-B\d{2}/i) || [])[0];
    const lv = !id && has(q, "how", "fix", "steps", "do we", "deal with") && Object.keys(HOW).find((k) => HOW[k].words.some((w) => has(q, w)));
    if (lv) {
      const l = S.leverT.find((x) => x.lever === lv);
      const top = S.ranked.filter((b) => b.levers[lv]).sort((a, b) => b.levers[lv] * b.area - a.levers[lv] * a.area).slice(0, 3);
      return { text: `**${LEVERS[lv].issue}**${l ? ` holds back ${l.blocks} blocks; fixing it is worth about ${fmt.n(l.t)} t FFB (${fmt.rm(l.t * S.price)}) a year` : " is not a problem in the blocks in view"}.\n\n` +
        `Typical steps (confirm with your agronomist):\n` + HOW[lv].steps.map((x) => `- ${x}`).join("\n") +
        (top.length ? `\n\nStart with: ${top.map((b) => `**${b.id}**`).join(", ")}.` : ""), chart: "levers" };
    }
    if (id) {
      const b = D.blocks.find((x) => x.id === id.toUpperCase());
      if (!b) return { text: `I could not find block ${id.toUpperCase()}. Block IDs look like EST005-D08-B01.` };
      const o = optimal(D, b);
      return { text: blockStory(b, S.price) + (o && o.max - o.now >= 0.05 ? `\n- **Max possible:** about ${fmt.n(o.max, 1)} t/ha/yr with its best conditions (${o.factors.slice(0, 2).map((f) => f.label.toLowerCase()).join(", ")} first).` : ""), chart: "block", block: b.id, topic: "block" };
    }
    const rt = relTopic(q);
    if (rt) { const fe = findEstate(D, q); const r = relAnswer(D, fe ? scope(D, fe.estate_name, S.price) : S, q, rt); if (r) return fe ? { ...r, text: `**${fe.estate_name}:**\n\n` + r.text } : r; }
    if (has(q, "lag", "earlier cycle", "previous cycle", "cycles ago") && has(q, "yield", "affect", "effect")) return { text: lagText(D), chart: "rel_rainfall_prior_90d_mm" };
    const est = findEstate(D, q);
    if (est) { const r = estateAnswer(D, S, est.estate_name, S.price); if (r) return r; }
    if (est) {
      const e = S.estates.find((x) => x.estate === est.estate_name) || scope(D, est.estate_name, S.price).estates[0];
      const top = D.blocks.filter((b) => b.estate === est.estate_name).sort((a, b) => a.rank - b.rank).slice(0, 3);
      return { text: `**${e.estate}** (${e.region}): ${e.blocks} blocks, average yield ${fmt.n(e.yield, 1)} t/ha/yr, ${fmt.signed(e.vs_peers)} t/ha/yr vs age peers. ${e.high} blocks are high risk next cycle; fixing controllable issues is worth about ${fmt.n(e.gain_t)} t (${fmt.rm(e.gain_t * S.price)}) a year.\n\nFirst blocks to fix:\n` + top.map((b) => `- **${b.id}**: ${b.action} (about ${fmt.n(b.gain_t)} t a year)`).join("\n"), chart: "top_blocks" };
    }
    if (has(q, "attention", "worst", "estate", "lag")) {
      const [a, b] = S.estates;
      const most = [...S.estates].sort((x, y) => y.high - x.high)[0];
      return { text: `**${a.estate}** needs the most attention: it lags its age peers most, at ${fmt.signed(a.vs_peers)} t/ha/yr${b ? `, followed by ${b.estate} (${fmt.signed(b.vs_peers)})` : ""}. **${most.estate}** has the most high-risk blocks (${most.high}). Open the Early warnings and Action plan pages for the blocks.`, chart: "estates" };
    }
    if (has(q, "risk", "under-perform", "underperform", "next cycle", "forecast", "warning", "drop")) {
      if (has(q, "accura", "trust", "error", "good")) return accuracy(D);
      const w = S.warnings.slice(0, 5);
      return { text: `**${S.high} blocks** are forecast high risk next cycle (well below their age peers). The five furthest behind:\n` + w.map((b) => `- **${b.id}** (${b.estate}): forecast ${fmt.n(b.fc, 1)} t/ha/yr, ${fmt.signed(b.fc_vs_peers)} vs peers. Fix: ${b.action.toLowerCase()}`).join("\n") + `\n\nAct now, before the harvest: each has a costed first action.`, chart: "risk" };
    }
    if (has(q, "accura", "trust", "model", "mae", "error")) return accuracy(D);
    if (has(q, "critical", "threshold", "ideal", "optim", "standard", "level", "range", "best", "boron", "phosph", "nitrogen") && has(q, "nutrient", "leaf", "boron", "phosph", "nitrogen", "potassium", "magnesium")) {
      const k = knowledgeAnswer(q.replace(/\bph\b/gi, ""));
      if (k) return { text: k.text + "\n\n**In your data:** " + D.nutrients.map((n) => `${n.share_below_pct}% of leaf samples are below the ${n.nutrient} critical level (${n.critical_level_pct}%)`).join("; ") + ".", chart: "rel_leaf_k_pct" };
    }
    if (has(q, "fertili", "nutrient", "potassium", "magnesium", "leaf")) {
      const lows = D.feeding.filter((f) => f.situation.startsWith("Low leaf despite"));
      return { text: `Fertilizer mostly reaches the palms: ${D.nutrients.map((n) => `${n.share_below_pct}% of samples are below the ${n.nutrient} critical level`).slice(0, 3).join("; ")}. Where leaf levels stay low **despite** fertilizer, yield trails peers (${lows.map((f) => `${f.nutrient}: ${fmt.signed(f.yield_vs_age_peers)} t/ha/yr`).join(", ")}): check application timing and drainage there before buying more.`, chart: "drivers" };
    }
    if (has(q, "ganoderma", "bagworm", "pest", "disease", "treat")) {
      const t = D.treatments.filter((x) => x.change_pct_points < 0).sort((a, b) => a.change_pct_points - b.change_pct_points).slice(0, 3);
      const g = S.leverT.find((l) => l.lever === "ganoderma");
      return { text: `${g ? `Ganoderma control is worth about ${fmt.n(g.t)} t FFB a year across ${g.blocks} blocks. ` : ""}The treatments that cut incidence most:\n` + t.map((x) => `- ${x.treatment_program} on ${x.pest}: ${fmt.signed(x.change_pct_points)} points next cycle (${x.block_cycles} block-cycles)`).join("\n"), chart: "levers" };
    }
    if (has(q, "harvest", "round", "interval")) {
      const l = S.leverT.find((x) => x.lever === "harvest_round");
      return { text: `Long harvest rounds cost yield: good practice is 7–10 days. ${l ? `Cutting rounds to 10 days is worth about ${fmt.n(l.t)} t FFB (${fmt.rm(l.t * S.price)}) a year across ${l.blocks} blocks.` : ""} Note that raw yield per cycle flatters slow rounds; this app annualises yield to compare fairly.`, chart: "levers" };
    }
    if (has(q, "age", "old", "young", "replant")) {
      const peak = [...D.age_curve].sort((a, b) => b.y - a.y)[0];
      return { text: `Palm age is the biggest driver of yield. It peaks at **${peak.palm_age_band}** (median ${fmt.n(peak.y, 1)} t/ha/yr). That is why every block is compared with its **age peers**, so old blocks are not blamed for their age.`, chart: "age_curve" };
    }
    if (has(q, "fix", "first", "worth", "value", "rm", "money", "action", "recommend", "priorit", "lever", "what should")) {
      const [a, b, c] = S.leverT;
      return { text: `Fixing every controllable issue is worth **${fmt.rm(S.totalRM)} a year** (${fmt.n(S.totalT)} t FFB), before costs. Biggest levers:\n` + [a, b, c].filter(Boolean).map((l) => `- **${l.issue}**: ${fmt.n(l.t)} t a year, ${l.blocks} blocks. Action: ${l.action}`).join("\n") + `\n\nStart with the top-ranked blocks on the Action plan; the top 10% hold about a fifth of the value.`, chart: "levers" };
    }
    if (has(q, "driver", "why", "cause", "explain")) {
      return { text: "The main drivers of yield, from a model checked on blocks it never saw:\n" + D.drivers.slice(0, 5).map((d) => `- ${d.label}: ${d.share_pct}% of explained variation`).join("\n") + "\n\nPalm age cannot be changed; the controllable ones become the levers on the Action plan.", chart: "drivers" };
    }
    const k = knowledgeAnswer(q);
    if (k) return k;
    if (has(q, "hello", "hi", "help", "what can")) {
      return { text: "I answer questions about the yield results: estates, blocks (e.g. EST005-D08-B01), risk next cycle, what to fix first and its value, fertilizer, pests, harvest rounds, forecast accuracy, and field conditions such as soil pH, rainfall, soil moisture and flooding, with agronomy references." };
    }
    return { text: `Here is the summary for the blocks in view: average yield ${fmt.n(S.yield, 1)} t/ha/yr (${fmt.signed(S.vs_peers)} vs age peers), ${S.high} high-risk blocks next cycle, and ${fmt.rm(S.totalRM)} a year at stake.\n\nTry asking about an estate, a block ID, risk, what to fix first, fertilizer or pests.`, chart: "estates", fallback: true };
  }

  function accuracy(D) {
    const m = D.forecast_metrics;
    return { text: `The forecast (${m.chosen_model}) is tested on blocks it never saw: average error **${m.model.mae} t/ha/yr** (R² ${m.model.r2}), ${m.mae_improvement_vs_last_cycle_pct}% better than assuming "same as last cycle". Each forecast has an 80% range (±${m.range_80_half_width} t/ha/yr), and ${m.range_80_coverage_pct}% of actual results fell inside it.`, chart: "accuracy" };
  }

  function blockStory(b, price) {
    const lev = Object.entries(b.levers).sort((x, y) => y[1] - x[1]);
    return `**${b.id}** (${b.estate}, ${b.division}; ${b.age_band}, ${fmt.n(b.area, 1)} ha)\n\n` +
      `- **Now:** ${fmt.n(b.yield, 1)} t/ha/yr, ${fmt.signed(b.vs_peers)} vs age peers (${fmt.n(b.peer, 1)}).\n` +
      `- **Next cycle:** forecast ${fmt.n(b.fc, 1)} t/ha/yr (80% range ${fmt.n(b.fc_low, 1)}–${fmt.n(b.fc_high, 1)}), risk **${b.risk}**.\n` +
      `- **Why:** ${b.issues || "no controllable issue stands out"}.\n` +
      `- **Do first:** ${b.action}. Worth about ${fmt.n(b.gain_t)} t FFB (${fmt.rm(b.gain_t * price)}) a year; rank ${b.rank} of 640.` +
      (lev.length > 1 ? `\n- **Other levers:** ${lev.slice(1, 4).map(([k, v]) => `${LEVERS[k].short} ${fmt.n(v, 2)} t/ha/yr`).join(", ")}.` : "");
  }

  /* ---------- AI (Option B): grounded on a results brief; key stays in this browser ---------- */
  const MODELS = ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-2.5-flash"];
  const SYSTEM = "You are PalmYield's assistant for oil palm plantation managers and agronomists. " +
    "Use three kinds of input, in this order: (1) RESULTS: numbers measured in the client's data; never invent or change numbers; " +
    "(2) KNOWLEDGE: sourced agronomy notes; name the source when you use one; " +
    "(3) your general oil palm agronomy knowledge, only when RESULTS and KNOWLEDGE do not cover the question, labelled 'General knowledge (not from your data)'. " +
    "Never refuse a reasonable agronomy question: answer it, and say which kind of input each part comes from. " +
    "Structure: **Answer** first (one or two sentences), then **Evidence from your data** (ranges, block counts, block IDs), then **Why**, then **What to do** (numbered practical steps), then expected value in RM when RESULTS give it. " +
    "For 'best value' questions (e.g. best soil pH) give the range where yield was best in the data AND the agronomy reference, and list blocks outside it. " +
    "Be honest about limits: the data is a synthetic sample of short harvest cycles, so long-delay weather effects need more history. Use markdown bold and short bullets. " +
    "If a chart would help, end with one line 'CHART: <name>' using one of: estates, risk, levers, top_blocks, drivers, age_curve, accuracy, block, " +
    "rel_soil_ph, rel_rainfall_prior_90d_mm, rel_rainfall_cycle_mm, rel_water_deficit_prior_90d_mm, rel_soil_moisture_pct, rel_flooding_days, rel_soil_organic_carbon_pct, rel_leaf_k_pct, rel_leaf_mg_pct, rel_leaf_n_pct, rel_fertilizer_total_kg_ha, rel_drainage_maintenance_score_1_5.";

  function context(D, S, q) {
    const lines = [
      `Scope: ${S.blocks.length} blocks, ${S.estates.length} estates. FFB price RM ${S.price}/t. Data: synthetic sample, ${D.meta.cycles} harvest cycles.`,
      `Average yield ${fmt.n(S.yield, 2)} t/ha/yr; vs age peers ${fmt.signed(S.vs_peers)}; high-risk blocks next cycle ${S.high}; value of fixing all controllable issues ${fmt.n(S.totalT)} t = ${fmt.rm(S.totalRM)} a year before costs.`,
      "Estates (vs age peers, high-risk blocks, gain t/yr): " + S.estates.map((e) => `${e.estate} ${fmt.signed(e.vs_peers)}, ${e.high}, ${fmt.n(e.gain_t)}`).join("; "),
      "Levers (issue: t/yr, blocks, action): " + S.leverT.map((l) => `${l.issue}: ${fmt.n(l.t)}, ${l.blocks}, ${l.action}`).join("; "),
      "Top 10 blocks (rank, id, estate, issues, first action, gain t/yr, risk): " + S.ranked.slice(0, 10).map((b) => `${b.rank} ${b.id} ${b.estate} [${b.issues}] ${b.action} ${b.gain_t} ${b.risk}`).join(" | "),
      "Most at risk next cycle (id, forecast, vs peers): " + S.warnings.slice(0, 8).map((b) => `${b.id} ${b.fc} ${fmt.signed(b.fc_vs_peers)}`).join("; "),
      "Drivers (share %): " + D.drivers.slice(0, 8).map((d) => `${d.label} ${d.share_pct}`).join("; "),
      "Patterns tested: " + D.patterns.map((p) => `${p.pattern}: ${p.verdict} (${p.evidence})`).join("; "),
      "Nutrients: " + D.nutrients.map((n) => `${n.nutrient} critical ${n.critical_level_pct}%, ${n.share_below_pct}% below`).join("; "),
      "Fertilizer vs leaf: " + D.feeding.map((f) => `${f.nutrient} ${f.situation}: ${f.share_pct}% of block-cycles, yield vs peers ${f.yield_vs_age_peers}`).join("; "),
      "Treatments (pest, program, change in incidence points): " + D.treatments.map((t) => `${t.pest} ${t.treatment_program} ${t.change_pct_points}`).join("; "),
      `Forecast accuracy: MAE ${D.forecast_metrics.model.mae} t/ha/yr, R2 ${D.forecast_metrics.model.r2}, 80% range coverage ${D.forecast_metrics.range_80_coverage_pct}%.`,
      "Field conditions vs yield (each range: values, block-cycles, mean t/ha/yr vs age peers): " + (D.relations || []).map((r) =>
        `${r.label} [${r.unit}]: ` + r.bins.map((x) => `${x.lo}-${x.hi} n${x.n} ${fmt.signed(x.gap)}`).join(", ") + ` (best ${r.best.lo}-${r.best.hi}; blocks in view in weakest range now: ${inWorst(S, r).length})`).join("; "),
      `Rainfall vs yield 0-3 harvest cycles later (Spearman rho): ${(D.rain_lags || []).map((l) => `lag ${l.lag}: ${l.rho}`).join(", ")}. One harvest cycle is about ${D.cycle_days || 15} days; the data covers ${D.meta.cycles} cycles (${D.meta.cycle_dates[0]} to ${D.meta.cycle_dates[D.meta.cycle_dates.length - 1]}).`,
      "Most acid blocks in view (id, soil pH, vs peers): " + S.blocks.filter((b) => b.signals && b.signals.soil_ph != null).sort((a, b) => a.signals.soil_ph - b.signals.soil_ph).slice(0, 8).map((b) => `${b.id} ${b.signals.soil_ph} ${fmt.signed(b.vs_peers)}`).join("; "),
    ];
    if (window.PYK) lines.push("\nKNOWLEDGE (sourced agronomy notes):\n" + PYK.NOTES.map((n) => `- ${n.title}: ${n.text} Steps: ${n.steps.join("; ")}. Source: ${PYK.cite(n).map((s) => s.name).join("; ")}`).join("\n"));
    const id = (q.match(/EST\d{3}-D\d{2}-B\d{2}/i) || [])[0];
    const b = id && D.blocks.find((x) => x.id === id.toUpperCase());
    if (b) lines.push("Block asked about: " + blockStory(b, S.price).replace(/\*\*/g, "") + " Signals: " + JSON.stringify(b.signals) + " History t/ha/yr by cycle: " + b.history.join(", "));
    if (D.optimal) {
      lines.push("Best conditions (range with the highest yield vs age peers; use these as targets, never invent others): " + D.optimal.factors.map((f) => `${f.label} ${optTarget(f)} (${fmt.signed(f.best_gap)} vs peers, n${f.best_n})`).join("; ") + ". " + D.optimal.cap_rule);
      const o = b && optimal(D, b);
      if (o) lines.push(`Best scenario for ${b.id}: now ${o.now} t/ha/yr, max ${o.max} t/ha/yr (+${fmt.n(o.max - o.now, 2)} = ${fmt.rm((o.max - o.now) * b.area * S.price)} a year on ${b.area} ha). Conditions (factor, now, target, gain t/ha/yr, gap vs best range): ` +
        o.factors.map((f) => `${f.label}, ${optVal(f, f.now)}, ${optTarget(f)}, +${f.gain}, ${f.gap}`).join("; ") + ". For 'max yield' or 'why low' questions answer with this ranked list, then steps and sources.");
      const fe = findEstate(D, q);
      if (fe) { const e = estateAnswer(D, S, fe.estate_name, S.price); if (e) lines.push(`Estate asked about (${fe.estate_name}): ` + e.text.replace(/\*\*/g, "").replace(/\n+/g, " ")); }
    }
    if (D.forecast_why && b && D.forecast_why[b.id]) lines.push(`Forecast drivers for ${b.id}: ` + JSON.stringify(D.forecast_why[b.id]));
    return lines.join("\n");
  }

  async function askGemini(key, D, S, q, history) {
    const contents = [...history.slice(-6).map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.text }] })),
      { role: "user", parts: [{ text: q }] }];
    const body = { systemInstruction: { parts: [{ text: SYSTEM + "\n\nRESULTS:\n" + context(D, S, q) }] }, contents,
      generationConfig: { temperature: 0.2, maxOutputTokens: 1600 } };
    let last = "";
    for (const m of MODELS) {
      try {
        const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 30000);
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body), signal: ctrl.signal });
        clearTimeout(timer);
        const j = await r.json();
        if (!r.ok) { last = (j.error && j.error.message) || r.statusText; if (r.status === 400 || r.status === 403) break; continue; }
        const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
        if (text) return { text, model: m };
        last = "empty answer";
      } catch (e) { last = e.name === "AbortError" ? "timed out" : e.message; }
    }
    throw new Error(last || "no answer");
  }

  /* Streaming version: calls onText(wholeTextSoFar) as the answer arrives, like a chat app. */
  async function askGeminiStream(key, D, S, q, history, onText) {
    const contents = [...history.slice(-6).map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.text }] })),
      { role: "user", parts: [{ text: q }] }];
    const body = JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM + "\n\nRESULTS:\n" + context(D, S, q) }] }, contents,
      generationConfig: { temperature: 0.2, maxOutputTokens: 1600 } });
    let last = "";
    for (const m of MODELS) {
      let text = "";
      try {
        const ctrl = new AbortController(); let timer = setTimeout(() => ctrl.abort(), 30000);
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:streamGenerateContent?alt=sse`, {
          method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body, signal: ctrl.signal });
        if (!r.ok) { clearTimeout(timer); const j = await r.json().catch(() => ({})); last = (j.error && j.error.message) || r.statusText; if (r.status === 400 || r.status === 403) break; continue; }
        const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { value, done } = await reader.read(); if (done) break;
          clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), 30000);
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line.startsWith("data:")) continue;
            try { const j = JSON.parse(line.slice(5)); text += (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join(""); onText(text); } catch { /* partial line */ }
          }
        }
        clearTimeout(timer);
        if (text.trim()) return { text: text.trim(), model: m };
        last = "empty answer";
      } catch (e) {
        if (text.trim()) return { text: text.trim(), model: m };
        last = e.name === "AbortError" ? "timed out" : e.message;
      }
    }
    throw new Error(last || "no answer");
  }

  /* Follow-up questions to offer after an answer, by topic. */
  function followUps(q, chart, D, S, topic) {
    const top = S.ranked[0] ? S.ranked[0].id : "EST005-D08-B01";
    const w = S.warnings[0] ? S.warnings[0].id : top;
    const worst = S.estates[0] ? S.estates[0].estate.replace(" Estate", "") : "Sepakau 2";
    const id = ((q.match(/EST\d{3}-D\d{2}-B\d{2}/i) || [])[0] || top).toUpperCase();
    const fe = findEstate(D, q);
    const qb = D.blocks.find((b) => b.id === id);
    const en = fe ? fe.estate_name.replace(" Estate", "") : (/EST\d{3}-D/i.test(q) && qb ? qb.estate.replace(" Estate", "") : worst);
    const byTopic = {
      best: [`Why is ${id} low?`, `What if we fix drains in ${id}?`, `What should ${en} fix first?`],
      why: [`What conditions give max yield for ${id}?`, `What if pH is 5.0 in ${id}?`, "Which blocks lose the most money?"],
      whatif: [`What conditions give max yield for ${id}?`, `Why is ${id} low?`],
      block: [`What conditions give max yield for ${id}?`, `Why is ${id} low?`],
      estate: [`Best soil pH for ${en} estate?`, `Why is ${(D.blocks.filter((b) => !fe || b.estate === fe.estate_name).sort((a, b) => a.rank - b.rank)[0] || { id: top }).id} low?`, "Which blocks lose the most money?"],
      money: [`Why is ${top} low?`, `What conditions give max yield for ${top}?`],
      drop: ["Which blocks will under-perform next cycle?", "Does rainfall affect yield in later cycles?"],
    };
    if (topic && byTopic[topic]) return byTopic[topic].filter((x) => x.toLowerCase() !== q.toLowerCase()).slice(0, 3);
    const by = {
      estates: [`What should ${worst} fix first?`, "Which blocks will under-perform next cycle?"],
      risk: [`Tell me about ${w}`, "What should we fix first, and what is it worth?"],
      levers: [`Tell me about ${top}`, "Which estate needs the most attention?"],
      block: ["What should we fix first, and what is it worth?", "How accurate is the forecast?"],
      drivers: ["Is fertilizer working?", "Which estate needs the most attention?"],
      accuracy: ["Which blocks will under-perform next cycle?", "Brief me on this cycle"],
      age_curve: ["What should we fix first, and what is it worth?", "Which blocks will under-perform next cycle?"],
      top_blocks: [`Tell me about ${top}`, "Which blocks will under-perform next cycle?"],
    };
    if (chart && chart.startsWith("rel_")) by[chart] = chart === "rel_soil_ph"
      ? ["Does rainfall affect yield in later cycles?", "Which blocks are too wet or flood?"]
      : ["What is the best soil pH for our blocks?", "Does rainfall affect yield in later cycles?"];
    return (by[chart] || ["Brief me on this cycle", "What should we fix first, and what is it worth?"]).filter((x) => x.toLowerCase() !== q.toLowerCase());
  }

  function splitChart(text) {
    const m = text.match(/\n?\s*CHART:\s*([a-z_]+)\s*$/i);
    return m ? { text: text.slice(0, m.index).trim(), chart: m[1].toLowerCase() } : { text, chart: null };
  }

  window.PY = { LEVERS, fmt, scope, briefing, simulate, answer, SUGGESTED, askGemini, askGeminiStream, followUps, splitChart, blockStory, nextCycleLabel, wavg,
    optimal, bestScenario, whyBlock, estateAnswer, optVal, optTarget, findEstate };
})();
