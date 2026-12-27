"""Compare the next-cycle forecast with and without delayed factors."""
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.model_selection import GroupKFold

OLD_FEATURES = [
    "yield_ann_t_ha_yr", "prev_yield_ann", "soil_ph", "rainfall_cycle_mm",
    "rainfall_prior_90d_mm", "soil_moisture_pct", "flooding_days",
    "leaf_n_pct", "leaf_k_pct", "leaf_mg_pct", "fertilizer_total_kg_ha",
    "drainage_maintenance_score_1_5", "bagworm_incidence_pct", "ganoderma_incidence_pct",
]


def add_lags(df):
    """Add rainfall 1-3 cycles earlier and pH/fertilizer change since the prior cycle."""
    d = df.sort_values(["block_id", "harvest_cycle_no"]).copy()
    g = d.groupby("block_id", sort=False)
    for lag in (1, 2, 3):
        d[f"rainfall_lag_{lag}"] = g["rainfall_cycle_mm"].shift(lag) if "rainfall_cycle_mm" in d else np.nan
    for col in ("soil_ph", "fertilizer_total_kg_ha"):
        if col in d:
            d[f"{col}_change"] = d[col] - g[col].shift(1)
    return d


def _cross_validated(train, features):
    X = train.reindex(columns=features, fill_value=0).apply(pd.to_numeric, errors="coerce").fillna(0)
    y = pd.to_numeric(train["next_yield_ann"], errors="coerce")
    folds = list(GroupKFold(min(5, train.block_id.nunique())).split(X, y, train.block_id))
    pred = np.zeros(len(train))
    for tr, te in folds:
        model = GradientBoostingRegressor(n_estimators=150, learning_rate=0.05,
                                          max_depth=2, random_state=42)
        model.fit(X.iloc[tr], y.iloc[tr])
        pred[te] = model.predict(X.iloc[te])
    return y.to_numpy(), pred


def compare_models(df):
    """Compare old features against the same model with delayed features."""
    train = add_lags(df).dropna(subset=["next_yield_ann"]).copy()
    if len(train) < 5 or train.block_id.nunique() < 5:
        return {"old_mae": None, "lag_mae": None, "improved": False,
                "detail": "Need about 2 years of block history; the short sample cannot establish delayed effects."}

    old_features = [c for c in OLD_FEATURES if c in train]
    lag_features = old_features + [f"rainfall_lag_{i}" for i in (1, 2, 3) if f"rainfall_lag_{i}" in train]
    lag_features += [c for c in ("soil_ph_change", "fertilizer_total_kg_ha_change") if c in train]

    y, old = _cross_validated(train, old_features)
    _, lag = _cross_validated(train, lag_features)
    old_mae, lag_mae = mean_absolute_error(y, old), mean_absolute_error(y, lag)
    return {
        "old_mae": round(float(old_mae), 3), "lag_mae": round(float(lag_mae), 3),
        "old_rmse": round(float(root_mean_squared_error(y, old)), 3),
        "lag_rmse": round(float(root_mean_squared_error(y, lag)), 3),
        "old_r2": round(float(r2_score(y, old)), 3), "lag_r2": round(float(r2_score(y, lag)), 3),
        "improved": lag_mae < old_mae,
        "mae_change_pct": round(100 * (lag_mae - old_mae) / old_mae, 1) if old_mae else 0.0,
        "detail": "Lagged rainfall and factor changes did not improve this short sample." if lag_mae >= old_mae
                  else "Lagged rainfall and factor changes improved the held-out forecast.",
    }
