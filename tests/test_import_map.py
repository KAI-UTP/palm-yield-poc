"""Loading a third-party provider's file with a column mapping (core/import_map.py)."""
import sys
from pathlib import Path

import pandas as pd

from core import import_map as M

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))
from prepare import RAW  # noqa: E402


def test_template_lists_every_pipeline_column_once():
    from prepare import required_columns
    t = M.load_template()
    assert {"source_column", "palmyield_column", "key_field"} <= set(t.columns)
    assert t.palmyield_column.tolist() == required_columns()
    assert set(M.KEY_COLS) <= set(t.palmyield_column[t.key_field == "yes"])


def test_mapping_renames_their_columns_and_the_report_passes():
    theirs = pd.read_csv(RAW, nrows=300).rename(columns={"block_id": "Block Code", "soil_ph": "Soil pH (H2O)", "ffb_yield_t_ha": "FFB Yield (t/ha)"})
    mapping = M.load_mapping(pd.DataFrame({"Source Column": ["block code", "SOIL PH (H2O)", "FFB Yield (t/ha)", "Not There"],
                                           "PalmYield Column": ["block_id", "soil_ph", "ffb_yield_t_ha", "weed_cover_pct"]}))
    out, info = M.map_columns(theirs, mapping)
    assert set(info["renamed"].values()) == {"block_id", "soil_ph", "ffb_yield_t_ha"} and info["not_found"] == ["Not There"]
    rep = M.check_report(out)
    assert rep.attrs["ready"] and (rep.status == "OK").all(), rep


def test_report_shows_missing_columns_and_wrong_values():
    df = pd.read_csv(RAW, nrows=300, dtype=str).drop(columns=["leaf_b_ppm", "productive_area_ha"])
    df.loc[3, "soil_ph"] = "n/a"
    df.loc[4, "soil_ph"] = "12"
    rep = M.check_report(df)
    text = rep.to_string()
    assert not rep.attrs["ready"]
    assert "leaf_b_ppm" in text and "productive_area_ha" in text
    assert "soil_ph: numbers only" in text and "soil_ph: plausible range" in text
