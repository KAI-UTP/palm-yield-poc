"""Best conditions per block: the max yield each block could reach, and which field conditions get it there.

For each controllable condition (soil pH, moisture, drainage, flooding, leaf N/K/Mg, fertilizer) the data is split into
ranges, and yield in each range is measured against age peers (so palm age does not hide the effect). The range with
the best yield is the target. A block outside it could gain the difference between its range and the best range.

These gains overlap (wet blocks are often badly drained too), so the total is capped at what the best blocks of the
same age really reach: the 90th percentile of yield vs age peers in the latest cycle. The per-factor gains are then
scaled to add up to that total. Association in a synthetic sample, not proven cause: confirm on trial blocks.
"""
import pandas as pd

# column, label, unit, fixed bins (None = fifths of the data), decimals, which way a fix can go.
# Agronomy limits the direction: nobody is told to cut leaf nutrients, fertilizer or drain upkeep, or to add flooding.
FACTORS = [
    ("soil_ph", "Soil pH", "pH", None, 1, "both"),
    ("soil_moisture_pct", "Soil moisture", "%", None, 0, "both"),
    ("drainage_maintenance_score_1_5", "Drainage upkeep score", "1-5", [0, 2.5, 3.5, 5], 1, "raise"),
    ("flooding_days", "Flooding days in the cycle", "days", [0, 1.5, 2.5, 100], 0, "lower"),
    ("leaf_n_pct", "Leaf nitrogen (N)", "%", None, 2, "raise"),
    ("leaf_k_pct", "Leaf potassium (K)", "%", None, 2, "raise"),
    ("leaf_mg_pct", "Leaf magnesium (Mg)", "%", None, 2, "raise"),
    ("fertilizer_total_kg_ha", "Fertilizer applied in the cycle", "kg/ha", None, 0, "raise"),
]
CAP_QUANTILE = 0.9
MIN_GAIN = 0.05  # t/ha/yr; smaller gains are noise


def _r(x, n=2):
    return None if pd.isna(x) else round(float(x), n)


def bin_table(df, col, bins=None, target="yield_vs_age_peers"):
    """Ranges of one condition with the mean yield vs age peers in each. Returns (table, cut used)."""
    x = df[col]
    cut = pd.cut(x, bins, include_lowest=True) if bins else pd.qcut(x, 5, duplicates="drop")
    t = df.groupby(cut, observed=True).agg(lo=(col, "min"), hi=(col, "max"), n=(col, "size"), gap=(target, "mean")).reset_index(drop=True)
    return t, cut


def factor_ranges(df):
    """For each factor: its ranges, the best one, and a function that finds the range of any value."""
    out = []
    for col, label, unit, bins, dec, way in FACTORS:
        if col not in df or df[col].notna().sum() < 50:
            continue
        t, _ = bin_table(df, col, bins)
        best = t.loc[t.gap.idxmax()]
        out.append({"key": col, "label": label, "unit": unit, "dec": dec, "way": way, "table": t, "best": best})
    return out


def _range_of(t, v):
    """Row of the range that holds value v (nearest range if v is outside all of them)."""
    inside = t[(t.lo <= v) & (v <= t.hi)]
    if len(inside):
        return inside.iloc[0]
    return t.iloc[((t.lo + t.hi) / 2 - v).abs().argmin()]


def _target(f):
    b, d = f["best"], f["dec"]
    return f"{b.lo:.{d}f}-{b.hi:.{d}f}"


def optimal_conditions(df):
    """Max possible yield per block and the conditions that get it there.

    Returns {"factors": [...best range per factor...], "cap_rule": str, "blocks": {block_id: {"now", "max", "factors": [...]}}}.
    Each block factor is [key, value now, gain toward max in t/ha/yr, gap vs the best range in t/ha/yr]; the target
    range for a key is in "factors" (kept once, not per block, so app.json stays small).
    """
    df = df.sort_values(["block_id", "harvest_cycle_no"])
    last = df.groupby("block_id").tail(1).set_index("block_id")
    ranges = factor_ranges(df)
    cap = last.groupby("palm_age_band").yield_vs_age_peers.quantile(CAP_QUANTILE)
    blocks = {}
    for bid, b in last.iterrows():
        raw = []
        for f in ranges:
            v = b.get(f["key"])
            if pd.isna(v):
                continue
            cur = _range_of(f["table"], v)
            d = float(f["best"].gap - cur.gap)
            way = "raise" if v < f["best"].lo else "lower"
            if d >= MIN_GAIN and not (f["best"].lo <= v <= f["best"].hi) and f["way"] in ("both", way):
                raw.append({"key": f["key"], "now": _r(v, f["dec"]), "raw": d})
        room = max(0.0, float(cap.get(b.palm_age_band, 0)) - float(b.yield_vs_age_peers))
        total = min(sum(x["raw"] for x in raw), room)
        scale = total / sum(x["raw"] for x in raw) if raw and total > 0 else 0
        # compact for the web app: [factor key, value now, gain toward max (t/ha/yr), gap vs the best range (t/ha/yr)]
        fs = sorted(([x["key"], x["now"], _r(x["raw"] * scale), _r(-x["raw"])] for x in raw), key=lambda x: -x[2])
        blocks[bid] = {"now": _r(b.yield_ann_t_ha_yr), "max": _r(b.yield_ann_t_ha_yr + total), "f": [x for x in fs if x[2] >= 0.01]}
    return {
        "factors": [{"key": f["key"], "label": f["label"], "unit": f["unit"], "target": _target(f), "lo": _r(f["best"].lo, 3), "hi": _r(f["best"].hi, 3), "dec": f["dec"], "best_gap": _r(f["best"].gap),
                     "best_n": int(f["best"].n)} for f in ranges],
        "cap_rule": f"Total capped at the {int(CAP_QUANTILE * 100)}th percentile of yield vs age peers in the latest cycle, so no block "
                    "is promised more than the best blocks of its age really reach.",
        "blocks": blocks,
    }


def summary(opt, top=5):
    """Plain-text facts for an AI brief: how far blocks are from their best, and the biggest condition gaps."""
    b = opt["blocks"]
    gaps = sorted(((k, v["max"] - v["now"]) for k, v in b.items()), key=lambda x: -x[1])
    by = {}
    for v in b.values():
        for k, _, gain, _ in v["f"]:
            by[k] = by.get(k, 0) + gain
    labels = {f["key"]: f for f in opt["factors"]}
    lines = ["Best range per condition (mean yield vs age peers in that range, block-cycles): " +
             "; ".join(f"{f['label']} {f['target']} {f['unit']} ({f['best_gap']:+.2f}, n={f['best_n']})" for f in opt["factors"]),
             "Conditions that hold back most yield (sum of block gains, t/ha/yr): " +
             "; ".join(f"{labels[k]['label']} {v:.1f}" for k, v in sorted(by.items(), key=lambda x: -x[1])),
             "Blocks furthest below their max (block, now, max t/ha/yr): " +
             "; ".join(f"{k} {b[k]['now']} -> {b[k]['max']}" for k, _ in gaps[:top]),
             opt["cap_rule"]]
    return "\n".join(lines)
