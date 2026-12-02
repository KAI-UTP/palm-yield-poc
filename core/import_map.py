"""Load a third-party data provider's file without code changes.

The provider's column names rarely match ours. A mapping file (data/mapping_template.csv) says which of their columns is
which of ours: fill in `source_column` next to each `palmyield_column` (leave it blank when the name already matches).

    df, info = map_columns(their_df, load_mapping(path))   # rename to our names
    report = check_report(df)                              # what is missing or looks wrong, before the pipeline runs
"""
import re
from pathlib import Path

import pandas as pd

TEMPLATE = Path(__file__).resolve().parents[1] / "data" / "mapping_template.csv"
KEY_COLS = ["block_id", "estate_name", "harvest_cycle_no", "palm_age_band", "ffb_yield_t_ha", "ffb_tonnes", "harvest_interval_days", "productive_area_ha"]
DATE_COLS = ["harvest_start_date", "harvest_end_date", "harvest_mid_date", "soil_sample_date", "leaf_sample_date"]
# Plausible ranges: a value outside is reported, not changed (the pipeline's own quality checks decide what to do)
RANGES = {
    "soil_ph": (3.0, 8.5), "ffb_yield_t_ha": (0, 8), "harvest_interval_days": (1, 60), "productive_area_ha": (0.1, 500),
    "palm_age_years": (0, 40), "rainfall_cycle_mm": (0, 2000), "rainfall_prior_90d_mm": (0, 4000), "flooding_days": (0, 60),
    "leaf_n_pct": (1, 4), "leaf_k_pct": (0.2, 2.5), "leaf_mg_pct": (0.05, 1), "fertilizer_total_kg_ha": (0, 3000),
    "drainage_maintenance_score_1_5": (1, 5), "road_accessibility_score_1_5": (1, 5), "harvest_cycle_no": (1, 1000),
}
PCT_SUFFIX = "_pct"


def _norm(s):
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def required_columns():
    """Our column names, in order: the template's palmyield_column."""
    return load_template().palmyield_column.tolist()


def load_template(path=TEMPLATE):
    return pd.read_csv(path, dtype=str, keep_default_na=False)


def load_mapping(path_or_df):
    """{their column: our column} from a filled-in mapping file (CSV path, file object or DataFrame)."""
    m = path_or_df if isinstance(path_or_df, pd.DataFrame) else pd.read_csv(path_or_df, dtype=str, keep_default_na=False)
    m.columns = [_norm(c) for c in m.columns]
    if not {"sourcecolumn", "palmyieldcolumn"} <= set(m.columns):
        raise ValueError("The mapping file needs the columns source_column and palmyield_column (download the template).")
    return {r.sourcecolumn.strip(): r.palmyieldcolumn.strip() for r in m.itertuples() if r.sourcecolumn.strip() and r.palmyieldcolumn.strip()}


def map_columns(df, mapping, ours=None):
    """Rename the provider's columns to ours. Matching ignores case, spaces and punctuation.

    Returns (renamed DataFrame with our columns first, info) where info lists what was renamed, mapping rows whose source
    column is not in the file, and the file's extra columns (kept at the end, ignored by the pipeline).
    """
    ours = ours or required_columns()
    by_norm = {_norm(c): c for c in df.columns}
    rename, not_found = {}, []
    for theirs, our in mapping.items():
        col = by_norm.get(_norm(theirs))
        if col is None:
            not_found.append(theirs)
        elif our in ours:
            rename[col] = our
    out = df.rename(columns=rename)
    # columns already named like ours (any case or spacing) also count
    our_norm = {_norm(c): c for c in ours}
    out = out.rename(columns={c: our_norm[_norm(c)] for c in out.columns if c not in ours and _norm(c) in our_norm and our_norm[_norm(c)] not in out.columns})
    out = out.loc[:, ~out.columns.duplicated()]
    extra = [c for c in out.columns if c not in ours]
    out = out[[c for c in ours if c in out.columns] + extra]
    return out, {"renamed": rename, "not_found": not_found, "extra": extra}


def check_report(df, ours=None):
    """What is missing or looks wrong, as a table: check, status (OK / Missing / Warning), detail. Never changes the data."""
    ours = ours or required_columns()
    rows = []
    add = lambda check, ok, detail, bad="Warning": rows.append({"check": check, "status": "OK" if ok else bad, "detail": detail})  # noqa: E731
    missing = [c for c in ours if c not in df.columns]
    add("Required columns present", not missing, f"{len(ours) - len(missing)} of {len(ours)}" + (f"; missing: {', '.join(missing[:12])}" + ("…" if len(missing) > 12 else "") if missing else ""), "Missing")
    key_missing = [c for c in KEY_COLS if c not in df.columns]
    add("Key fields present (block, cycle, yield, area, interval)", not key_missing, ", ".join(key_missing) or "all present", "Missing")
    have = [c for c in KEY_COLS if c in df.columns]
    if have:
        blank = int(df[have].isna().any(axis=1).sum())
        add("Key fields filled in", blank == 0, f"{blank:,} rows have a blank key field" if blank else "no blanks")
    if {"block_id", "harvest_cycle_no"} <= set(df.columns):
        dup = int(df.duplicated(["block_id", "harvest_cycle_no"]).sum())
        add("One row per block per harvest cycle", dup == 0, f"{dup:,} duplicate rows" if dup else "no duplicates")
    for c in df.columns:
        if c not in ours:
            continue
        x = df[c]
        if c in RANGES or c.endswith(PCT_SUFFIX):
            num = pd.to_numeric(x, errors="coerce")
            text = int((num.isna() & x.notna() & (x.astype(str).str.strip() != "")).sum())
            if text:
                add(f"{c}: numbers only", False, f"{text:,} values are not numbers, e.g. {x[num.isna() & x.notna()].astype(str).iloc[0]!r}")
            lo, hi = RANGES.get(c, (0, 100))
            out = int(((num < lo) | (num > hi)).sum())
            if out:
                add(f"{c}: plausible range {lo} to {hi}", False, f"{out:,} values outside, e.g. {num[(num < lo) | (num > hi)].iloc[0]}")
        if c in DATE_COLS:
            bad = int((pd.to_datetime(x, errors="coerce").isna() & x.notna()).sum())
            if bad:
                add(f"{c}: readable dates", False, f"{bad:,} values are not dates")
    if not any(r["status"] != "OK" for r in rows[4:]):
        add("Values look right (numbers, ranges, dates)", True, "no problems found")
    rep = pd.DataFrame(rows)
    rep.attrs["ready"] = not (rep.status == "Missing").any()
    return rep


def write_template(columns, path=TEMPLATE, examples=None):
    """Write the mapping template: one row per PalmYield column, source_column for the provider to fill in."""
    examples = examples or {}
    pd.DataFrame({"source_column": [examples.get(c, "") for c in columns], "palmyield_column": columns,
                  "key_field": ["yes" if c in KEY_COLS else "" for c in columns]}).to_csv(path, index=False)
