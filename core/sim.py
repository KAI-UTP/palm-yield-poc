"""Multi-factor yield simulation for the browser."""
from pathlib import Path
import os
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor

ROOT = Path(__file__).resolve().parents[1]
BASE = Path(os.environ.get("PALM_DATA_DIR") or ROOT / "data")

FEATURES = [
    "soil_ph", "rainfall_cycle_mm", "rainfall_prior_90d_mm", "soil_moisture_pct",
    "flooding_days", "leaf_n_pct", "leaf_k_pct", "leaf_mg_pct",
    "fertilizer_total_kg_ha", "drainage_maintenance_score_1_5",
    "bagworm_incidence_pct", "rhinoceros_beetle_incidence_pct", "ganoderma_incidence_pct",
]


def train_sim(df, out_dir=None):
    """Train one Gradient Boosting model across all simulator factors."""
    features = [c for c in FEATURES if c in df.columns]
    if not features:
        raise ValueError("No simulator features found in df")
    target = "yield_vs_age_peers" if "yield_vs_age_peers" in df.columns else "yield_ann_t_ha_yr"
    if target not in df.columns:
        raise ValueError("train_sim needs yield_vs_age_peers or yield_ann_t_ha_yr")

    X = df[features].apply(pd.to_numeric, errors="coerce")
    medians = X.median(numeric_only=True).fillna(0)
    X = X.fillna(medians)
    y = pd.to_numeric(df[target], errors="coerce")
    valid = y.notna()

    model = GradientBoostingRegressor(n_estimators=300, learning_rate=0.05,
                                      max_depth=3, subsample=0.8, random_state=42)
    model.fit(X.loc[valid], y.loc[valid])
    bundle = {"model": model, "columns": features, "medians": medians.to_dict(),
              "target": target, "features": features}

    out = Path(out_dir or BASE / "model")
    out.mkdir(parents=True, exist_ok=True)
    joblib.dump(bundle, out / "sim_model.joblib")
    return bundle


def export_curves(bundle_or_df, df=None):
    """Return about 10 response points per factor for app.json."""
    if isinstance(bundle_or_df, dict):
        bundle = bundle_or_df
        source = df
    else:
        source = bundle_or_df
        bundle = train_sim(source)
    if source is None:
        med = bundle["medians"]
        source = pd.DataFrame({c: [med[c]] for c in bundle["columns"]})

    model, features = bundle["model"], bundle["columns"]
    med = pd.Series(bundle["medians"])
    base = med.reindex(features).fillna(0).to_frame().T
    curves = {}

    for feature in features:
        if feature not in source:
            continue
        vals = pd.to_numeric(source[feature], errors="coerce").dropna()
        if vals.empty:
            continue
        lo, hi = float(vals.quantile(.02)), float(vals.quantile(.98))
        if lo == hi:
            lo, hi = lo - 1.0, hi + 1.0
        grid = np.linspace(lo, hi, 10)
        gains = []
        baseline_yield = float(model.predict(base)[0])
        for value in grid:
            row = base.copy()
            row[feature] = value
            gains.append(float(model.predict(row)[0] - baseline_yield))

        if feature == "flooding_days":
            running, floor = [], 0.0
            for gain in gains:
                floor = min(floor, gain)
                running.append(floor)
            gains = running

        curves[feature] = [[round(float(x), 2), round(float(g), 3)]
                           for x, g in zip(grid, gains)]
    return curves


def export_forecast_why(df, bundle=None):
    """Create per-block top-3 factor effects for the latest cycle."""
    if bundle is None:
        bundle = train_sim(df)
    model, features = bundle["model"], bundle["columns"]
    med = pd.Series(bundle["medians"])
    latest = df[df.harvest_cycle_no == df.harvest_cycle_no.max()].copy()
    targets = {"soil_ph": 5.2, "flooding_days": 0,
               "drainage_maintenance_score_1_5": 5,
               "leaf_n_pct": med.get("leaf_n_pct", 2.5),
               "leaf_k_pct": 1.10, "leaf_mg_pct": 0.30,
               "fertilizer_total_kg_ha": med.get("fertilizer_total_kg_ha", 0),
               "bagworm_incidence_pct": 0, "rhinoceros_beetle_incidence_pct": 0,
               "ganoderma_incidence_pct": 0}

    out = {}
    for row in latest.itertuples(index=False):
        base = med.reindex(features).fillna(0).to_frame().T
        for feature in features:
            if hasattr(row, feature) and getattr(row, feature) is not None:
                base[feature] = getattr(row, feature)
        before = float(model.predict(base)[0])
        effects = []
        for feature in features:
            if feature not in targets:
                continue
            changed = base.copy()
            changed[feature] = targets[feature]
            effect = float(model.predict(changed)[0] - before)
            if feature == "flooding_days" and float(changed[feature].iloc[0]) > float(base[feature].iloc[0]):
                effect = 0.0
            effects.append({"factor": feature, "effect": round(effect, 2)})
        out[getattr(row, "block_id")] = sorted(effects, key=lambda x: abs(x["effect"]), reverse=True)[:3]
    return out
