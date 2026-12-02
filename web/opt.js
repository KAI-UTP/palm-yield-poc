/* PalmYield best conditions card (Li Kai): max possible yield for a block vs actual, and the gain per field condition.
   Data: D.optimal from core/optimal.py. Use it anywhere with ${window.PYOPT && PYOPT.card(block)}; it shows nothing without data. */
(function () {
  const html = htm.bind(React.createElement);
  const { fmt } = PY;

  function card(b, D) {
    D = D || window.PYOPT.D;
    if (typeof b === "string") b = D && D.blocks.find((x) => x.id === b.toUpperCase());
    const o = D && b && PY.optimal(D, b);
    if (!o) return null;
    const price = (window.PYOPT.price || D.meta.price);
    const up = Math.max(0, o.max - o.now);
    const pct = (v) => Math.max(2, Math.min(100, (v / o.max) * 100));
    const biggest = o.factors.length ? o.factors[0].gain : 1;
    return html`<div class="card opt-card">
      <h2>Max possible yield</h2>
      <p class="small muted" style=${{ margin: "2px 0 10px" }}>With the field conditions that gave the best yield in your data, capped at what the best blocks of this age reach.</p>
      <div class="opt-bars">
        <div class="opt-row"><span>Now</span><div class="opt-track"><i style=${{ width: pct(o.now) + "%" }}></i></div><b>${fmt.n(o.now, 1)} t/ha</b></div>
        <div class="opt-row"><span>Max</span><div class="opt-track"><i class="max" style=${{ width: pct(o.max) + "%" }}></i></div><b>${fmt.n(o.max, 1)} t/ha</b></div>
      </div>
      <p style=${{ margin: "10px 0" }}>${up >= 0.05 ? html`Gap <b>+${fmt.n(up, 1)} t/ha/yr</b>, about <b>${fmt.rm(up * b.area * price)} a year</b> on ${fmt.n(b.area, 1)} ha.` : "This block already reaches what the best blocks of its age reach."}</p>
      ${o.factors.length > 0 && html`<div class="table-wrap"><table class="t"><thead><tr><th>Condition</th><th class="num">Now</th><th>Target</th><th class="num">Gain t/ha</th></tr></thead><tbody>
        ${o.factors.map((f) => html`<tr key=${f.key}><td>${f.label}<div class="opt-gain"><i style=${{ width: Math.max(4, (f.gain / biggest) * 100) + "%" }}></i></div></td>
          <td class="num">${PY.optVal(f, f.now)}</td><td class="small">${PY.optTarget(f)} <span class="muted">(${f.dir})</span></td><td class="num"><b>+${fmt.n(f.gain, 2)}</b></td></tr>`)}
      </tbody></table></div>`}
      <p class="small muted" style=${{ marginTop: 8 }}>Synthetic sample data. Targets are where yield was best in this data; confirm with your agronomist.</p>
    </div>`;
  }

  window.PYOPT = { card, D: null, price: null };
})();
