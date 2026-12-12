"""Harvest performance for managers: harvest timing, yield per cycle and estate, income from prime-age palms.

harvest_timing(df) builds the `harvest` part of web/data/app.json. It reads the prepared harvest-cycle table
(one row per block per cycle, as pipeline/prepare.py writes it) and nothing else, so it runs on any source.

Use it from web/build_data.py:   data["harvest"] = harvest_timing(df)
"""
import pandas as pd

from core.store import FFB_PRICE_2025

# Harvest round length bins (days between rounds). The sample runs from 10 to 19 days.
INTERVAL_BINS = [(10, 12), (13, 14), (15, 16), (17, 19)]
MIN_ROWS_FOR_BEST = 30  # a bin needs this many block-cycles before it can be called "best"
SEASON_NOTE = ("A seasonal pattern needs at least 12 months of data; we have {first} to {last} "
               "({cycles} harvest cycles), so no seasonal claim is made yet.")


def _r(x, n=2):
    return None if x is None or pd.isna(x) else round(float(x), n)


def _wavg(d, col="yield_ann_t_ha_yr"):
    a = d.productive_area_ha.sum()
    return float((d[col] * d.productive_area_ha).sum() / a) if a else float("nan")


def interval_bins(df):
    """Yield by harvest round length, measured against age peers so palm age doesn't hide the effect."""
    rows = []
    for lo, hi in INTERVAL_BINS:
        d = df[(df.harvest_interval_days >= lo) & (df.harvest_interval_days <= hi)]
        rows.append({"label": f"{lo}-{hi} days", "lo": lo, "hi": hi, "n": int(len(d)),
                     "blocks": int(d.block_id.nunique()),
                     "gap": _r(d.yield_vs_age_peers.median()) if len(d) else None,
                     "y": _r(d.yield_ann_t_ha_yr.median(), 1) if len(d) else None,
                     "loss_pct": _r(d.estimated_field_loss_pct.median(), 1) if len(d) and "estimated_field_loss_pct" in d else None,
                     "ripe_pct": _r(d.ripe_bunch_pct.median(), 1) if len(d) and "ripe_bunch_pct" in d else None})
    ok = [r for r in rows if r["n"] >= MIN_ROWS_FOR_BEST and r["gap"] is not None]
    best = max(ok, key=lambda r: r["gap"]) if ok else None
    worst = min(ok, key=lambda r: r["gap"]) if ok else None
    for r in rows:
        r["best"] = best is not None and r["label"] == best["label"]
    return rows, best, worst


def by_cycle(df, price):
    """Estate-wide yield and income in each harvest cycle."""
    out = []
    for c, d in df.groupby("harvest_cycle_no"):
        t = float(d.ffb_tonnes.sum())
        out.append({"cycle": int(c), "start": str(pd.to_datetime(d.harvest_start_date).min().date()),
                    "end": str(pd.to_datetime(d.harvest_end_date).max().date()),
                    "yield": _r(_wavg(d)), "vs_peers": _r(_wavg(d, "yield_vs_age_peers")),
                    "ffb_t": _r(t, 0), "rm": _r(t * price, 0),
                    "interval": _r(d.harvest_interval_days.median(), 0)})
    return out


def by_estate(df, price):
    """Each estate: latest-cycle yield, yield per cycle, income and prime-age income."""
    last_c = df.harvest_cycle_no.max()
    out = []
    for e, d in df.groupby("estate_name"):
        last = d[d.harvest_cycle_no == last_c]
        prime = d[d.is_prime_age]
        t_all, t_prime = float(d.ffb_tonnes.sum()), float(prime.ffb_tonnes.sum())
        loss = ((last.age_band_median_t_ha_yr - last.yield_ann_t_ha_yr).clip(lower=0) * last.productive_area_ha).sum() \
            if "age_band_median_t_ha_yr" in last else float("nan")
        out.append({
            "estate": e, "estate_id": str(d.estate_id.iloc[0]), "blocks": int(d.block_id.nunique()),
            "area": _r(last.productive_area_ha.sum(), 1),
            "yield": _r(_wavg(last)), "vs_peers": _r(_wavg(last, "yield_vs_age_peers")),
            "below_peers": int((last.yield_vs_age_peers < 0).sum()),
            "interval": _r(last.harvest_interval_days.median(), 0),
            "cycles": [_r(_wavg(g)) for _, g in d.groupby("harvest_cycle_no")],
            "ffb_t": _r(t_all, 0), "rm": _r(t_all * price, 0), "rm_year": _rm_year(last, price),
            "loss_t_year": _r(loss, 0), "loss_rm_year": _r(loss * price, 0),
            "prime_blocks": int(prime.block_id.nunique()), "prime_rm": _r(t_prime * price, 0),
            "prime_rm_year": _rm_year(last[last.is_prime_age], price),
        })
    return sorted(out, key=lambda r: r["vs_peers"] if r["vs_peers"] is not None else 0)


def prime_income(df, price):
    """Income from prime-age blocks (11-20 years: Early Prime, Prime, Late Prime) against the rest."""
    last = df[df.harvest_cycle_no == df.harvest_cycle_no.max()]
    out = {}
    for key, d, dl in (("prime", df[df.is_prime_age], last[last.is_prime_age]),
                       ("other", df[~df.is_prime_age], last[~last.is_prime_age])):
        t = float(d.ffb_tonnes.sum())
        out[key] = {"blocks": int(d.block_id.nunique()), "area": _r(dl.productive_area_ha.sum(), 1),
                    "yield": _r(_wavg(dl)), "ffb_t": _r(t, 0), "rm": _r(t * price, 0),
                    "rm_year": _rm_year(dl, price),
                    "rm_ha_year": _r(_wavg(dl) * price, 0) if len(dl) else None}
    total = out["prime"]["rm_year"] + out["other"]["rm_year"]
    out["share_pct"] = _r(100 * out["prime"]["rm_year"] / total, 1) if total else None
    out["bands"] = sorted(df[df.is_prime_age].palm_age_band.unique().tolist())
    return out


BLOCK_COLS = [("ffb_t", "ffb_tonnes", 1), ("bunches", "bunch_count", 0), ("bunch_kg", "avg_bunch_weight_kg", 1),
              ("ripe_pct", "ripe_bunch_pct", 1), ("loss_pct", "estimated_field_loss_pct", 1), ("oer_pct", "oil_to_bunch_pct", 1)]


def block_detail(df, price):
    """Latest cycle in detail for each block, as compact rows (keys in `block_cols`) to keep app.json small."""
    s = df.sort_values(["block_id", "harvest_cycle_no"])
    intervals = s.groupby("block_id").harvest_interval_days.apply(lambda x: [int(v) for v in x])
    last = s.groupby("block_id").tail(1).set_index("block_id")
    cols = [c for c in BLOCK_COLS if c[1] in last]
    keys = [k for k, _, _ in cols] + ["start", "end", "interval", "intervals", "team", "rm"]
    rows = {}
    for bid, b in last.iterrows():
        rows[bid] = [_r(b[c], n) for _, c, n in cols] + [
            str(pd.to_datetime(b.harvest_start_date).date()), str(pd.to_datetime(b.harvest_end_date).date()),
            int(b.harvest_interval_days), intervals.loc[bid],
            str(b["harvest_team"]) if "harvest_team" in b else None, _r(b.ffb_tonnes * price, 0)]
    return keys, rows


def _rm_year(last, price):
    """Income a year at the latest cycle's rate: annualised yield x productive area x FFB price."""
    return _r((last.yield_ann_t_ha_yr * last.productive_area_ha).sum() * price, 0)


def harvest_timing(df, price=FFB_PRICE_2025):
    """The `harvest` part of app.json: when and how to harvest for the best yield, and the income it brings."""
    need = {"block_id", "estate_name", "harvest_cycle_no", "harvest_interval_days", "ffb_tonnes",
            "yield_ann_t_ha_yr", "yield_vs_age_peers", "productive_area_ha", "is_prime_age"}
    missing = need - set(df.columns)
    if missing:
        raise ValueError(f"harvest_timing needs these columns: {sorted(missing)}")
    bins, best, worst = interval_bins(df)
    block_cols, block_rows = block_detail(df, price)
    mid = pd.to_datetime(df["harvest_mid_date"] if "harvest_mid_date" in df else df.harvest_end_date)
    first, last = mid.min(), mid.max()  # label the period by the middle of each harvest round
    cycles = int(df.harvest_cycle_no.nunique())
    months = (last.year - first.year) * 12 + last.month - first.month + 1
    if best:
        finding = (f"Rounds of {best['label']} give the best yield: {best['gap']:+.2f} t/ha/yr against age peers "
                   f"({best['n']} block-cycles)")
        if worst and worst["label"] != best["label"]:
            finding += f", against {worst['gap']:+.2f} for {worst['label']}"
        finding += "."
    else:
        finding = "Not enough block-cycles in any harvest round range to name the best one."
    return {
        "price": price,
        "intervals": bins,
        "best_interval": best["label"] if best else None,
        "finding": finding,
        "interval_median": _r(df.harvest_interval_days.median(), 0),
        "cycles": by_cycle(df, price),
        "estates": by_estate(df, price),
        "prime": prime_income(df, price),
        "block_cols": block_cols,
        "blocks": block_rows,
        "period": {"first": str(first.date()), "last": str(last.date()), "cycles": cycles, "months": int(months),
                   "label": f"{first.strftime('%b')}-{last.strftime('%b %Y')}"},
        "seasonal": {"ready": months >= 12,
                     "note": SEASON_NOTE.format(first=first.strftime("%b"), last=last.strftime("%b %Y"), cycles=cycles)
                     if months < 12 else "Twelve months or more of data: seasonal pattern can be measured."},
    }
