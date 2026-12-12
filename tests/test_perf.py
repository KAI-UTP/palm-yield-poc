"""William, Week 1: harvest timing (core/perf.py), one access level, performance view and change log (web/)."""
import json
import re
from pathlib import Path

import pytest

from core.perf import INTERVAL_BINS, harvest_timing

WEB = Path(__file__).resolve().parents[1] / "web"


def read(name):
    return (WEB / name).read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def harvest(results):
    return harvest_timing(results.df)


def test_harvest_interval_bins_cover_every_row(results, harvest):
    df = results.df
    assert [(b["lo"], b["hi"]) for b in harvest["intervals"]] == INTERVAL_BINS
    assert sum(b["n"] for b in harvest["intervals"]) == len(df)  # 10 to 19 days, nothing left out


def test_best_harvest_round_is_the_highest_against_age_peers(harvest):
    bins = [b for b in harvest["intervals"] if b["n"] >= 30]
    best = [b for b in harvest["intervals"] if b["best"]]
    assert len(best) == 1 and best[0]["label"] == harvest["best_interval"]
    assert best[0]["gap"] == max(b["gap"] for b in bins)
    assert harvest["best_interval"] in harvest["finding"]


def test_harvest_per_cycle_estate_and_block(results, harvest):
    df = results.df
    assert [c["cycle"] for c in harvest["cycles"]] == sorted(df.harvest_cycle_no.unique().tolist())
    assert abs(sum(c["ffb_t"] for c in harvest["cycles"]) - df.ffb_tonnes.sum()) < len(harvest["cycles"])
    assert {e["estate"] for e in harvest["estates"]} == set(df.estate_name)
    assert all(len(e["cycles"]) == len(harvest["cycles"]) for e in harvest["estates"])
    assert len(harvest["blocks"]) == df.block_id.nunique()
    assert all(len(row) == len(harvest["block_cols"]) for row in harvest["blocks"].values())


def test_prime_age_income(harvest):
    p = harvest["prime"]
    assert p["prime"]["blocks"] > 0 and p["prime"]["rm_year"] > 0
    assert all("Prime" in band for band in p["bands"])
    assert 0 < p["share_pct"] < 100


def test_seasonal_pattern_labelled_honestly(harvest):
    assert harvest["period"]["months"] < 12 and harvest["seasonal"]["ready"] is False
    assert "12 months" in harvest["seasonal"]["note"]


def test_harvest_is_small_json(harvest):
    size = len(json.dumps(harvest, separators=(",", ":")))
    assert size < 150_000, size  # the app also runs on phones in the field


def test_harvest_timing_names_missing_columns(results):
    with pytest.raises(ValueError, match="harvest_interval_days"):
        harvest_timing(results.df.drop(columns=["harvest_interval_days"]))


def test_one_access_level_no_role_logins():
    app = read("app.js")
    for gone in ("ROLES", "function SignIn", "function Access", "function NoAccess", "Sign out"):
        assert gone not in app, gone
    assert "const allowed = () => true" in app
    assert "canAssign: true" in app
    assert "All teams</option>" in app  # My tasks shows every team, with a filter


def test_home_is_map_with_chat():
    app = read("app.js")
    assert "function MapChat" in app
    assert re.search(r"home: \(\) => html`<\$\{MapChat\}", app)
    assert "map-pop" in app and "blockReason" in app and "blockPotential" in app


def test_performance_view_drills_down_and_waits_for_other_parts():
    perf = read("perf.js")
    assert "window.PYPERF = {" in perf
    for fn in ("function overview()", "function estate(id)", "function block(id)", "function Crumbs"):
        assert fn in perf, fn
    assert "window.PYOPT && PYOPT.card" in perf and "window.PYSIM && PYSIM.mini" in perf  # optional slots
    assert "Synthetic sample data" in perf


def test_change_log_api_and_storage():
    log = read("log.js")
    assert "window.PYLOG = {" in log
    for fn in ("function add(", "function list(", "function timeline("):
        assert fn in log, fn
    for t in ("liming", "fertilizer", "drain", "pest", "other"):
        assert f'["{t}"' in log, t
    assert "localStorage" in log and "py.orders.v3" in log  # work order history feeds the timeline
    assert "fileName(" in log  # an attachment keeps only its file name
