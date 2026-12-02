"""Best conditions per block (core/optimal.py)."""
from core import optimal as O


def test_every_block_gets_a_capped_max(results):
    df = results.df
    opt = O.optimal_conditions(df)
    last = df.sort_values("harvest_cycle_no").groupby("block_id").tail(1).set_index("block_id")
    cap = last.groupby("palm_age_band").yield_vs_age_peers.quantile(O.CAP_QUANTILE)
    assert len(opt["blocks"]) == df.block_id.nunique()
    for bid, o in opt["blocks"].items():
        assert o["max"] >= o["now"] - 1e-6
        b = last.loc[bid]
        # never promise more than the best blocks of the same age really reach
        assert o["max"] - o["now"] <= max(0, cap[b.palm_age_band] - b.yield_vs_age_peers) + 0.02
        assert abs(sum(f[2] for f in o["f"]) - (o["max"] - o["now"])) < 0.1


def test_fixes_only_go_the_agronomically_sensible_way(results):
    opt = O.optimal_conditions(results.df)
    rng = {f["key"]: f for f in opt["factors"]}
    for o in opt["blocks"].values():
        for key, now, gain, gap in o["f"]:
            f = rng[key]
            assert gain > 0 and gap < 0
            assert not (f["lo"] <= now <= f["hi"])  # a block already in the best range gains nothing
            if key in ("leaf_n_pct", "leaf_k_pct", "leaf_mg_pct", "fertilizer_total_kg_ha", "drainage_maintenance_score_1_5"):
                assert now < f["lo"], key  # never "cut fertilizer" or "cut drain upkeep"
            if key == "flooding_days":
                assert now > f["hi"]


def test_summary_names_the_best_ranges(results):
    s = O.summary(O.optimal_conditions(results.df))
    assert "Soil pH" in s and "Blocks furthest below their max" in s
