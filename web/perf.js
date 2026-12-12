/* PalmYield harvest performance (PYPERF): overall, then an estate, then a block with its change log.
   Reads D.harvest (core/perf.py harvest_timing) and D.blocks; works without D.harvest, with less detail.
   Calls other parts only through window.X?.fn(): PYLOG (change log), PYOPT (best conditions), PYSIM (simulator).
   Routes: #/perf · #/perf/estate/<estate id> · #/perf/block/<block id> */
(function () {
  const { useState, useMemo } = React;
  const html = htm.bind(React.createElement);
  const { fmt } = PY;
  const ui = () => window.PYUI;
  let cur = null;  // { D, S, ctx }: set by bind() so overview(), estate(id) and block(id) need no arguments

  const H = (D) => D.harvest || null;
  const short = (e) => (e || "").replace(" Estate", "");
  const estateOf = (D, key) => D.estates.find((e) => e.estate_id === key || e.estate_name === key);
  const detail = (D, id) => {  // latest-cycle detail row for a block, as an object
    const h = H(D), r = h && h.blocks && h.blocks[id];
    return r ? Object.fromEntries(h.block_cols.map((k, i) => [k, r[i]])) : null;
  };
  const dmy = (iso) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");
  const slowRound = (h, days) => { const x = h && days != null && h.intervals.find((r) => days >= r.lo && days <= r.hi); return !!(x && x.gap < 0); };
  const logCount = (id) => (window.PYLOG ? PYLOG.list(id).length : 0);

  /* ---------- Small pieces ---------- */
  function Crumbs({ items }) {
    return html`<nav class="crumbs" aria-label="Breadcrumb">${items.map(([label, href], i) => html`<span key=${i}>${i > 0 && html`<span class="sep">›</span>`}${href && i < items.length - 1 ? html`<a href=${href}>${label}</a>` : html`<b>${label}</b>`}</span>`)}
      <span class="chip syn">Synthetic sample data</span></nav>`;
  }

  class SlotGuard extends React.Component {  // another person's card must never break this page
    constructor(p) { super(p); this.state = { err: false }; }
    static getDerivedStateFromError() { return { err: true }; }
    render() { return this.state.err ? html`<p class="small muted">This card could not be shown.</p>` : this.props.children; }
  }
  function Slot({ fn, b, title, empty }) {
    let out = null;
    if (typeof fn === "function") { try { out = fn(b); } catch (e) { out = null; } }
    if (out == null || out === false) return html`<div class="card slot-empty"><h3>${title}</h3><p class="small muted">${empty}</p></div>`;
    return html`<${SlotGuard}>${typeof out === "string" ? html`<div class="card" dangerouslySetInnerHTML=${{ __html: out }}></div>` : out}<//>`;
  }

  /* ---------- Charts ---------- */
  function intervalChart(h) {
    const { base, AX } = ui();
    const bins = h.intervals.filter((x) => x.n > 0);
    return base({
      grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, formatter: (p) => { const x = bins[p[0].dataIndex]; return `Harvest round ${x.label}<br>${fmt.signed(x.gap)} t/ha/yr vs age peers (median)<br>median yield ${fmt.n(x.y, 1)} t/ha/yr<br>ripe bunches ${fmt.n(x.ripe_pct, 1)}% · field loss ${fmt.n(x.loss_pct, 1)}%<br>${fmt.n(x.n)} block-cycles`; } },
      xAxis: { type: "category", data: bins.map((x) => x.label), ...AX, name: "days", nameLocation: "end", nameTextStyle: { color: "#7A847E", fontSize: 11 } },
      yAxis: { type: "value", ...AX, name: "t/ha/yr vs peers", nameTextStyle: { color: "#7A847E", fontSize: 11 } },
      series: [{ type: "bar", barMaxWidth: 54, data: bins.map((x) => ({ value: x.gap, itemStyle: { color: x.best ? "#2E7D4F" : x.gap < 0 ? "#C0392B" : "#8FBF9F", borderRadius: 3 } })),
        label: { show: true, position: "top", fontSize: 11, color: "#4A5650", formatter: (p) => fmt.signed(p.value) } }],
    });
  }
  function cycleChart(cycles, title) {
    const { base, AX } = ui();
    return base({
      tooltip: { trigger: "axis" }, legend: { bottom: 0, textStyle: { fontSize: 11 } }, grid: { left: 8, right: 8, top: 24, bottom: 30, containLabel: true },
      xAxis: { type: "category", data: cycles.map((c) => `C${c.cycle}\n${new Date(c.end + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`), ...AX, axisLabel: { ...AX.axisLabel, fontSize: 10 } },
      yAxis: [{ type: "value", ...AX, name: "t/ha/yr", min: (v) => Math.floor(v.min - 1), max: (v) => Math.ceil(v.max + 1), nameTextStyle: { color: "#7A847E", fontSize: 11 } }, { type: "value", ...AX, name: "t FFB", splitLine: { show: false }, nameTextStyle: { color: "#7A847E", fontSize: 11 } }],
      series: [
        { name: "FFB harvested (t)", type: "bar", yAxisIndex: 1, data: cycles.map((c) => c.ffb_t), itemStyle: { color: "rgba(199,120,31,.35)", borderRadius: 3 }, barMaxWidth: 34 },
        { name: title || "Yield (t/ha/yr)", type: "line", data: cycles.map((c) => c.yield), color: "#12241C", symbolSize: 7, label: { show: true, fontSize: 10, position: "top", formatter: (p) => fmt.n(p.value, 1) } },
      ],
    });
  }
  function estateChart(D, e) {
    const { base, AX } = ui();
    const h = H(D), overall = h.cycles.map((c) => c.yield);
    return base({
      tooltip: { trigger: "axis" }, legend: { bottom: 0, textStyle: { fontSize: 11 } }, grid: { left: 8, right: 16, top: 16, bottom: 30, containLabel: true },
      xAxis: { type: "category", data: h.cycles.map((c) => `C${c.cycle}`), ...AX },
      yAxis: { type: "value", ...AX, min: (v) => Math.floor(v.min - 1), max: (v) => Math.ceil(v.max + 1) },
      series: [{ name: short(e.estate), type: "line", data: e.cycles, color: "#2E7D4F", symbolSize: 7, label: { show: true, fontSize: 10, position: "top", formatter: (p) => fmt.n(p.value, 1) } },
        { name: "All estates", type: "line", data: overall, color: "#7A847E", lineStyle: { type: "dashed" }, symbol: "none" }],
    });
  }
  /* Block history with change log markers: each entry sits on the cycle in which it was done. */
  function blockChart(D, b, d, entries) {
    const { base, AX } = ui();
    const dates = D.meta.cycle_dates;
    const cats = [...dates.map((x, i) => `C${i + 1}`), "Next"];
    const catOf = (date) => { const i = dates.findIndex((x) => date <= x); return i < 0 ? "Next" : `C${i + 1}`; };
    const byCat = {};
    entries.forEach((e) => { const c = catOf(e.date); (byCat[c] = byCat[c] || []).push(e); });
    const marks = Object.entries(byCat).map(([c, es]) => ({ xAxis: c, label: { formatter: es.length > 1 ? `${es.length} changes` : (window.PYLOG ? PYLOG.typeLabel(es[0].type) : "Change"), fontSize: 10, color: "#2F6FB0" }, lineStyle: { color: "#2F6FB0", type: "solid", width: 1.5 } }));
    const series = [
      { name: "Actual", type: "line", data: [...b.history, null], color: "#12241C", symbolSize: 7,
        markLine: marks.length ? { symbol: ["none", "pin"], symbolSize: 14, silent: false, data: marks, tooltip: { formatter: (p) => (byCat[p.data.xAxis] || []).map((e) => `${dmy(e.date)} · ${e.what}`).join("<br>") } } : undefined },
      { name: "Age peers", type: "line", data: cats.map(() => b.peer), color: "#7A847E", lineStyle: { type: "dashed" }, symbol: "none" },
      { name: "Forecast", type: "scatter", data: [...b.history.map(() => null), b.fc], color: b.risk === "High" ? "#C0392B" : "#C7781F", symbolSize: 13, z: 5 },
    ];
    const yAxis = [{ type: "value", ...AX, name: "t/ha/yr", min: (v) => Math.floor(Math.min(v.min, b.fc_low || v.min) - 1), max: (v) => Math.ceil(Math.max(v.max, b.peer) + 1) }];
    if (d && d.intervals) {
      yAxis.push({ type: "value", ...AX, name: "round, days", min: 0, max: 30, splitLine: { show: false } });
      series.unshift({ name: "Harvest round (days)", type: "bar", yAxisIndex: 1, data: [...d.intervals, null], itemStyle: { color: "rgba(47,111,176,.16)", borderRadius: 3 }, barMaxWidth: 26 });
    }
    return base({ tooltip: { trigger: "axis" }, legend: { bottom: 0, textStyle: { fontSize: 11 } }, grid: { left: 8, right: 8, top: 26, bottom: 30, containLabel: true },
      xAxis: { type: "category", data: cats, ...AX }, yAxis, series });
  }

  /* ---------- Overall ---------- */
  function Overview({ D, S, ctx }) {
    const { Kpi, Head, Chart, download, blockLoss } = ui();
    const h = H(D);
    const price = ctx.price;
    const below = D.blocks.filter((b) => b.vs_peers < 0).length;
    const lossT = D.blocks.reduce((s, b) => s + blockLoss(b), 0);
    const [sort, setSort] = useState("loss");
    const estates = useMemo(() => {
      const rows = (h ? h.estates : []).map((e) => ({ ...e, loss_t: e.loss_t_year }));
      const fromBlocks = h ? null : [...new Set(D.blocks.map((b) => b.estate))].map((name) => {
        const bs = D.blocks.filter((b) => b.estate === name), area = bs.reduce((s, b) => s + b.area, 0);
        return { estate: name, estate_id: (estateOf(D, name) || {}).estate_id, blocks: bs.length, yield: bs.reduce((s, b) => s + b.yield * b.area, 0) / area,
          vs_peers: bs.reduce((s, b) => s + b.vs_peers * b.area, 0) / area, below_peers: bs.filter((b) => b.vs_peers < 0).length, loss_t: bs.reduce((s, b) => s + blockLoss(b), 0) };
      });
      const list = fromBlocks || rows;
      const key = { loss: (e) => -(e.loss_t || 0), yield: (e) => e.yield, peers: (e) => e.vs_peers, name: (e) => e.estate }[sort];
      return [...list].sort((a, b) => (sort === "name" ? key(a).localeCompare(key(b)) : key(a) - key(b)));
    }, [D, sort]);
    const lastC = h && h.cycles.at(-1);
    const incomeYear = h ? h.estates.reduce((s, e) => s + (e.rm_year || 0), 0) * (price / h.price) : null;
    const recent = window.PYLOG ? PYLOG.list().slice(0, 8) : [];
    const th = (k, label, cls) => html`<th class=${(cls || "") + " sortable" + (sort === k ? " on" : "")} onClick=${() => setSort(k)}>${label}${sort === k ? " ↓" : ""}</th>`;
    return html`<div>
      <${Crumbs} items=${[["Overall", "#/perf"]]} />
      <${Head} eyebrow="Harvest performance" title="Overall, all estates" sub=${lastC ? `Latest harvest cycle C${lastC.cycle}: ${dmy(lastC.start)} to ${dmy(lastC.end)} · ${D.meta.blocks} blocks in ${D.meta.estates} estates` : `${D.meta.blocks} blocks in ${D.meta.estates} estates`}>
        ${ctx.estate && html`<a class="btn sm" href=${"#/perf/estate/" + (estateOf(D, ctx.estate) || {}).estate_id}>Open ${short(ctx.estate)} →</a>`}
      </${Head}>
      <div class="grid g4" style=${{ marginBottom: 16 }}>
        <${Kpi} label="Yield, latest cycle (annualised)" value=${fmt.n(lastC ? lastC.yield : S.yield, 1) + " t/ha"} note=${html`<span class=${(lastC ? lastC.vs_peers : S.vs_peers) < 0 ? "down" : "up"}>${fmt.signed(lastC ? lastC.vs_peers : S.vs_peers)}</span> t/ha/yr vs age peers`} />
        <${Kpi} label="FFB income a year" value=${incomeYear != null ? fmt.rm(incomeYear) : "–"} note=${lastC ? `at the latest cycle's rate · ${fmt.rm(lastC.ffb_t * price)} in cycle C${lastC.cycle}` : "needs the harvest data"} />
        <${Kpi} label="Blocks below age peers" value=${`${below} of ${D.blocks.length}`} cls="down" note=${`${fmt.rm(lossT * price)} a year lost against age peers`} />
        <${Kpi} label="Income from prime-age palms" value=${h ? fmt.rm(h.prime.prime.rm_year * (price / h.price)) : "–"} note=${h ? `${fmt.n(h.prime.share_pct, 0)}% of income from ${h.prime.prime.blocks} blocks aged 11–20 years` : ""} />
      </div>
      ${h ? html`<div class="grid g2">
        <div class="card"><div class="card-head"><div><h2>Best harvest round</h2><p>Yield against age peers by days between harvest rounds</p></div></div>
          <${Chart} option=${intervalChart(h)} height=${250} />
          <div class="notice info" style=${{ marginTop: 10 }}><b>${h.finding}</b> Longer rounds leave more fruit overripe and on the ground: field loss ${fmt.n(h.intervals[0].loss_pct, 1)}% at ${h.intervals[0].label} against ${fmt.n(h.intervals.at(-1).loss_pct, 1)}% at ${h.intervals.at(-1).label}.</div></div>
        <div class="card"><div class="card-head"><div><h2>Yield per harvest cycle</h2><p>All estates, area-weighted; bars are tonnes of FFB harvested</p></div></div>
          <${Chart} option=${cycleChart(h.cycles)} height=${250} />
          <div class="notice" style=${{ marginTop: 10 }}>📅 <b>Seasonal pattern:</b> ${h.seasonal.note}</div></div>
      </div>
      <div class="card" style=${{ marginTop: 16 }}><div class="card-head"><div><h2>Income from prime-age palms</h2><p>Prime age is 11–20 years (${h.prime.bands.join(", ")}): the years that pay for the plantation</p></div></div>
        <div class="table-wrap"><table class="t"><thead><tr><th></th><th class="num">Blocks</th><th class="num">Area (ha)</th><th class="num">Yield, t/ha/yr</th><th class="num">RM per ha a year</th><th class="num">Income a year</th><th class="num">Harvested ${h.period.label}</th></tr></thead><tbody>
          ${[["Prime age (11–20 y)", h.prime.prime], ["Young and old", h.prime.other]].map(([l, p]) => html`<tr key=${l}><td><b>${l}</b></td><td class="num">${p.blocks}</td><td class="num">${fmt.n(p.area)}</td><td class="num">${fmt.n(p.yield, 1)}</td><td class="num">${fmt.rm(p.rm_ha_year * (price / h.price))}</td><td class="num"><b>${fmt.rm(p.rm_year * (price / h.price))}</b></td><td class="num">${fmt.n(p.ffb_t)} t · ${fmt.rm(p.ffb_t * price)}</td></tr>`)}
        </tbody></table></div></div>`
      : html`<div class="notice info">Harvest timing and income appear once the data includes the <code>harvest</code> results (core/perf.py).</div>`}
      <div class="card" style=${{ marginTop: 16 }}><div class="card-head"><div><h2>Estates</h2><p>Click an estate for its blocks, worst first. Loss is yield below age peers, valued at RM ${fmt.n(price)} a tonne.</p></div>
        <button class="btn sm" onClick=${() => download("estate_performance.csv", estates.map((e) => ({ estate: e.estate, blocks: e.blocks, yield_t_ha_yr: e.yield, vs_age_peers: e.vs_peers, blocks_below_peers: e.below_peers, harvest_round_days: e.interval ?? "", loss_t_yr: Math.round(e.loss_t || 0), loss_rm_yr: Math.round((e.loss_t || 0) * price), income_rm_yr: e.rm_year != null ? Math.round(e.rm_year * (price / h.price)) : "" })))}>⇩ Export</button></div>
        <div class="table-wrap"><table class="t"><thead><tr>${th("name", "Estate")}${th("yield", "Yield", "num")}${th("peers", "vs peers", "num")}<th class="num">Below peers</th>${h && html`<th class="num">Harvest round</th>`}${th("loss", "Lost a year", "num")}${h && html`<th class="num">Income a year</th><th>Trend</th>`}</tr></thead><tbody>
          ${estates.map((e) => html`<tr key=${e.estate} class="click" onClick=${() => ui().go("perf/estate/" + e.estate_id)}><td><a href=${"#/perf/estate/" + e.estate_id}><b>${short(e.estate)}</b></a><div class="small muted">${e.blocks} blocks</div></td>
            <td class="num">${fmt.n(e.yield, 1)}</td><td class=${"num " + (e.vs_peers < 0 ? "down" : "up")}>${fmt.signed(e.vs_peers)}</td><td class="num">${e.below_peers}</td>
            ${h && html`<td class="num">${fmt.n(e.interval)} days</td>`}<td class="num"><b>${fmt.rm((e.loss_t || 0) * price)}</b></td>
            ${h && html`<td class="num">${fmt.rm(e.rm_year * (price / h.price))}</td><td><${Spark} v=${e.cycles} /></td>`}</tr>`)}
        </tbody></table></div></div>
      ${window.PYLOG && html`<div class="card" style=${{ marginTop: 16 }}><div class="card-head"><div><h2>Latest changes recorded</h2><p>Every action logged on a block, newest first</p></div>
        ${recent.length > 0 && html`<button class="btn sm" onClick=${() => download("change_log.csv", PYLOG.toRows(PYLOG.list()))}>⇩ Export change log</button>`}</div>
        ${recent.length ? html`<div class="list">${recent.map((e) => html`<div class="li" key=${e.id}><span class="tl-ico">${PYLOG.TYPE_ICON[e.type]}</span><div class="main-t"><b><a href=${"#/perf/block/" + e.block}>${e.block}</a> · ${PYLOG.typeLabel(e.type)}</b><span>${e.what}${e.by ? " · " + e.by : ""}</span></div><span class="small muted">${dmy(e.date)}</span></div>`)}</div>`
          : html`<p class="small muted">Nothing logged yet. Open a block and use "Record a change".</p>`}</div>`}
    </div>`;
  }

  function Spark({ v }) {  // tiny trend line for a table row
    if (!v || v.length < 2) return null;
    const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1, w = 70, hgt = 20;
    const pts = v.map((y, i) => `${(i / (v.length - 1)) * w},${hgt - ((y - lo) / span) * hgt}`).join(" ");
    const up = v.at(-1) >= v[0];
    return html`<svg width=${w} height=${hgt + 2} viewBox=${`0 -1 ${w} ${hgt + 2}`} aria-label=${up ? "rising" : "falling"}><polyline points=${pts} fill="none" stroke=${up ? "#2E7D4F" : "#C0392B"} stroke-width="1.6" /></svg>`;
  }

  /* ---------- One estate ---------- */
  function Estate({ D, S, ctx, id }) {
    const { Kpi, Head, Chart, Risk, download, blockLoss, blockReason } = ui();
    const est = estateOf(D, id);
    const [n, setN] = useState(30);
    if (!est) return html`<div class="card"><h2>Estate not found</h2><a class="btn" href="#/perf">Back to overall</a></div>`;
    const h = H(D), e = h && h.estates.find((x) => x.estate === est.estate_name);
    const price = ctx.price;
    const blocks = D.blocks.filter((b) => b.estate === est.estate_name).map((b) => ({ ...b, loss: blockLoss(b), d: detail(D, b.id) })).sort((a, b) => b.loss - a.loss || a.vs_peers - b.vs_peers);
    const area = blocks.reduce((s, b) => s + b.area, 0);
    const yld = blocks.reduce((s, b) => s + b.yield * b.area, 0) / area, gap = blocks.reduce((s, b) => s + b.vs_peers * b.area, 0) / area;
    const lossT = blocks.reduce((s, b) => s + b.loss, 0);
    const best = h && h.intervals.find((x) => x.best);
    const longRounds = h ? blocks.filter((b) => b.d && slowRound(h, b.d.interval)).length : 0;
    return html`<div>
      <${Crumbs} items=${[["Overall", "#/perf"], [short(est.estate_name), null]]} />
      <${Head} eyebrow="Harvest performance · estate" title=${est.estate_name} sub=${`${est.region_name} · ${est.mill_name} · ${blocks.length} blocks · ${fmt.n(area)} ha`}>
        <button class="btn" onClick=${() => ctx.setEstate(est.estate_name)}>Filter the app to this estate</button>
        <button class="btn dark" onClick=${() => ctx.ask(`Why is ${est.estate_name} below its age peers, and what should we fix first?`)}>✦ Ask about it</button>
      </${Head}>
      <div class="grid g4" style=${{ marginBottom: 16 }}>
        <${Kpi} label="Yield, latest cycle" value=${fmt.n(yld, 1) + " t/ha"} note=${html`<span class=${gap < 0 ? "down" : "up"}>${fmt.signed(gap)}</span> t/ha/yr vs age peers`} />
        <${Kpi} label="Lost against age peers" value=${fmt.rm(lossT * price)} cls="down" note=${`${fmt.n(lossT)} t FFB a year · ${blocks.filter((b) => b.vs_peers < 0).length} blocks below peers`} />
        <${Kpi} label="FFB income a year" value=${e ? fmt.rm(e.rm_year * (price / h.price)) : "–"} note=${e ? `${fmt.rm(e.prime_rm_year * (price / h.price))} from ${e.prime_blocks} prime-age blocks` : ""} />
        <${Kpi} label="Harvest round" value=${e ? fmt.n(e.interval) + " days" : "–"} note=${best ? `${longRounds} block${longRounds === 1 ? "" : "s"} on rounds that yield below age peers; best is ${best.label}` : ""} />
      </div>
      ${e && html`<div class="grid g2" style=${{ marginBottom: 16 }}>
        <div class="card"><h2 style=${{ marginBottom: 6 }}>Yield per harvest cycle</h2><${Chart} option=${estateChart(D, e)} height=${230} /></div>
        <div class="card"><h2>Where this estate loses yield</h2><p class="small muted" style=${{ marginBottom: 8 }}>Main issue on the blocks below their age peers</p>
          <${IssueList} blocks=${blocks.filter((b) => b.vs_peers < 0)} price=${price} /></div>
      </div>`}
      <div class="card"><div class="card-head"><div><h2>Blocks, biggest loss first</h2><p>Click a block for its latest cycle, history and change log</p></div>
        <button class="btn sm" onClick=${() => download(`${short(est.estate_name).replace(/\s+/g, "_")}_blocks.csv`, blocks.map((b) => ({ block: b.id, division: b.division, age_band: b.age_band, yield_t_ha_yr: b.yield, age_peers: b.peer, vs_peers: b.vs_peers, loss_rm_yr: Math.round(b.loss * price), top_reason: blockReason(D, b), harvest_round_days: b.d ? b.d.interval : "", risk: b.risk, changes_logged: logCount(b.id) })))}>⇩ Export</button></div>
        <div class="table-wrap"><table class="t"><thead><tr><th>Block</th><th>Age</th><th class="num">Yield</th><th class="num">vs peers</th><th class="num">Lost a year</th><th>Top reason</th><th class="num">Round</th><th>Risk</th><th class="num">Log</th></tr></thead><tbody>
          ${blocks.slice(0, n).map((b) => html`<tr key=${b.id} class="click" onClick=${() => ui().go("perf/block/" + b.id)}><td><a href=${"#/perf/block/" + b.id}><b>${b.id}</b></a><div class="small muted">${b.division}</div></td>
            <td class="small">${b.age_band}</td><td class="num">${fmt.n(b.yield, 1)}</td><td class=${"num " + (b.vs_peers < 0 ? "down" : "up")}>${fmt.signed(b.vs_peers)}</td>
            <td class="num"><b>${b.loss > 0 ? fmt.rm(b.loss * price) : "–"}</b></td><td class="small">${blockReason(D, b)}</td>
            <td class=${"num" + (b.d && slowRound(h, b.d.interval) ? " down" : "")}>${b.d ? b.d.interval + " d" : "–"}</td><td><${Risk} r=${b.risk} /></td><td class="num">${logCount(b.id) || ""}</td></tr>`)}
        </tbody></table></div>
        ${n < blocks.length && html`<div style=${{ textAlign: "center", marginTop: 12 }}><button class="btn" onClick=${() => setN(n + 30)}>Show more (${blocks.length - n})</button></div>`}
      </div>
    </div>`;
  }

  function IssueList({ blocks, price }) {
    const { blockLoss } = ui();
    const by = {};
    blocks.forEach((b) => { const k = (b.issues || "").split(/[,;]/)[0].trim() || "Age and site (no controllable issue)"; (by[k] = by[k] || { n: 0, t: 0 }); by[k].n += 1; by[k].t += blockLoss(b); });
    const rows = Object.entries(by).sort((a, b) => b[1].t - a[1].t).slice(0, 6);
    if (!rows.length) return html`<p class="muted small">Every block is at or above its age peers.</p>`;
    const max = rows[0][1].t || 1;
    return html`<div class="issue-bars">${rows.map(([k, v]) => html`<div key=${k} class="ib"><div class="small"><b>${k}</b> <span class="muted">· ${v.n} block${v.n > 1 ? "s" : ""}</span></div>
      <div class="ib-row"><div class="ib-bar"><i style=${{ width: (100 * v.t) / max + "%" }}></i></div><span class="small">${fmt.rm(v.t * price)}/yr</span></div></div>`)}</div>`;
  }

  /* ---------- One block ---------- */
  function Block({ D, S, ctx, id }) {
    const { Kpi, Head, Chart, Risk, blockLoss, blockReason, blockPotential } = ui();
    const b = D.blocks.find((x) => x.id === String(id || "").toUpperCase());
    const ver = window.PYLOG ? PYLOG.useLogVersion() : 0;
    const entries = useMemo(() => (window.PYLOG && b ? PYLOG.timeline(b.id).filter((e) => e.source === "log" || /done/.test(e.what)) : []), [b && b.id, ver, ctx.orders]);
    if (!b) return html`<div class="card"><h2>Block not found</h2><p class="muted">Check the block ID, for example EST005-D08-B01.</p><a class="btn" href="#/perf">Back to overall</a></div>`;
    const est = estateOf(D, b.estate);
    const d = detail(D, b.id), h = H(D);
    const price = ctx.price;
    const best = h && h.intervals.find((x) => x.best);
    const pot = blockPotential(D, b);
    const loss = blockLoss(b);
    const cells = d ? [
      ["Harvest round", `${d.interval} days`, best ? (d.interval > best.hi ? `slower than the best ${best.label}` : `within the best ${best.label}`) : "", slowRound(h, d.interval)],
      ["FFB harvested", `${fmt.n(d.ffb_t, 1)} t`, `${fmt.rm(d.ffb_t * price)} at RM ${fmt.n(price)}/t`],
      ["Bunches", fmt.n(d.bunches), `average ${fmt.n(d.bunch_kg, 1)} kg a bunch`],
      ["Ripe bunches", `${fmt.n(d.ripe_pct, 1)}%`, "share of bunches cut ripe", d.ripe_pct < 88],
      ["Field loss", `${fmt.n(d.loss_pct, 1)}%`, "fruit left in the field", d.loss_pct > 3],
      ["Oil to bunch", `${fmt.n(d.oer_pct, 1)}%`, "oil extraction potential"],
    ] : [];
    return html`<div>
      <${Crumbs} items=${[["Overall", "#/perf"], [short(b.estate), "#/perf/estate/" + (est ? est.estate_id : "")], [b.id, null]]} />
      <${Head} eyebrow=${`Harvest performance · block · ${b.division}`} title=${b.id} sub=${`${b.name} · ${b.age_band} (${b.age} years) · ${fmt.n(b.area, 1)} ha · ${b.soil}`}>
        <a class="btn" href=${"#/block/" + b.id}>Block profile</a>
        <a class="btn" href="#log-form" onClick=${(e) => { e.preventDefault(); const el = document.getElementById("log-form"); if (el) el.scrollIntoView({ behavior: "smooth" }); }}>＋ Record a change</a>
        <button class="btn dark" onClick=${() => ctx.ask(`Why is ${b.id} low, and what gives max yield for this block?`)}>✦ Ask about it</button>
      </${Head}>
      <div class="grid g4" style=${{ marginBottom: 16 }}>
        <${Kpi} label="Yield, latest cycle" value=${fmt.n(b.yield, 1) + " t/ha"} note=${html`<span class=${b.vs_peers < 0 ? "down" : "up"}>${fmt.signed(b.vs_peers)}</span> vs age peers (${fmt.n(b.peer, 1)})`} />
        <${Kpi} label="Lost against age peers" value=${loss > 0 ? fmt.rm(loss * price) : "–"} cls=${loss > 0 ? "down" : ""} note=${loss > 0 ? `${fmt.n(loss)} t FFB a year` : "at or above its age peers"} />
        <${Kpi} label="Potential gain" value=${fmt.rm(pot.t * price)} cls="up" note=${`${fmt.n(pot.ha, 2)} t/ha/yr from ${pot.src}`} />
        <${Kpi} label="Forecast next cycle" value=${fmt.n(b.fc, 1) + " t/ha"} note=${html`${fmt.n(b.fc_low, 1)}–${fmt.n(b.fc_high, 1)} · <${Risk} r=${b.risk} />`} />
      </div>
      <div class="grid g-wide">
        <div class="card"><div class="card-head"><div><h2>Yield by harvest cycle</h2><p>Blue pins mark changes from the log, on the cycle in which they were done</p></div></div>
          <${Chart} option=${blockChart(D, b, d, entries)} height=${290} /></div>
        <div class="card"><h2>Latest cycle in detail</h2>
          <p class="small muted" style=${{ marginBottom: 10 }}>${d ? `Cycle ${D.meta.cycle_dates.length}: ${dmy(d.start)} to ${dmy(d.end)}${d.team ? " · " + d.team : ""}` : "Detail appears once the data includes the harvest results."}</p>
          ${d && html`<div class="detail-grid">${cells.map(([k, v, note, bad]) => html`<div key=${k}><div class="small muted">${k}</div><b class=${bad ? "down" : ""}>${v}</b><div class="small muted">${note}</div></div>`)}</div>`}
          <div class="notice info" style=${{ marginTop: 12 }}><b>Top reason:</b> ${blockReason(D, b)}.<br /><b>Do first:</b> ${b.action}.</div>
        </div>
      </div>
      <div class="grid g2" style=${{ marginTop: 16 }}>
        <${Slot} fn=${window.PYOPT && PYOPT.card} b=${b} title="Best conditions for max yield" empty="Max yield and the gap per factor appear here when the best-conditions part is added." />
        <${Slot} fn=${window.PYSIM && PYSIM.mini} b=${b} title="Simulate changes" empty="A quick what-if for this block appears here when the simulator part is added." />
      </div>
      <div class="grid g2" style=${{ marginTop: 16 }}>
        <div class="card" id="log-form"><h2>Record a change</h2><p class="small muted" style=${{ marginBottom: 10 }}>If something changes on this block, record it here, so its effect on yield can be checked cycles later.</p>
          ${window.PYLOG ? html`<${PYLOG.Form} block=${b.id} by=${ctx.user.name} baseline=${b.yield} toast=${ctx.toast} />` : html`<p class="muted">The change log is not loaded.</p>`}</div>
        <div class="card"><div class="card-head"><div><h2>Change log</h2><p>Changes recorded and work order history, newest first</p></div>
          ${window.PYLOG && PYLOG.list(b.id).length > 0 && html`<button class="btn sm" onClick=${() => ui().download(`${b.id}_change_log.csv`, PYLOG.toRows(PYLOG.list(b.id)))}>⇩ Export</button>`}</div>
          ${window.PYLOG ? html`<${PYLOG.Timeline} block=${b.id} />` : null}</div>
      </div>
    </div>`;
  }

  /* ---------- Page and router ---------- */
  function Page({ D, S, ctx, route }) {
    const [, kind, id] = route || [];
    bind({ D, S, ctx });
    if (kind === "estate" && id) return estate(decodeURIComponent(id));
    if (kind === "block" && id) return block(decodeURIComponent(id));
    return overview();
  }

  function bind(c) { cur = c; }
  const need = () => { if (!cur) throw new Error("PYPERF.bind({ D, S, ctx }) first"); return cur; };
  function overview() { const c = need(); return html`<${Overview} ...${c} />`; }
  function estate(id) { const c = need(); return html`<${Estate} key=${id} ...${c} id=${id} />`; }
  function block(id) { const c = need(); return html`<${Block} key=${id} ...${c} id=${id} />`; }

  window.PYPERF = { Page, bind, overview, estate, block, detail };
})();
