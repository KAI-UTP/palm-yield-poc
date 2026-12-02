"""Checks on the PalmYield web app files (no browser needed)."""
import html
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

WEB = Path(__file__).resolve().parents[1] / "web"


def read(name):
    return (WEB / name).read_text(encoding="utf-8")


def test_manifest_is_installable():
    m = json.loads(read("manifest.webmanifest"))
    assert m["display"] == "standalone" and m["start_url"]
    sizes = {i["sizes"] for i in m["icons"]}
    assert {"192x192", "512x512"} <= sizes
    for icon in m["icons"]:
        assert (WEB / icon["src"]).exists(), icon["src"]


def test_offline_cache_lists_files_that_exist():
    sw = read("sw.js")
    shell = re.search(r"const SHELL = \[(.*?)\];", sw, re.S).group(1)
    for path in re.findall(r'"([^"]+)"', shell):
        if path == "./":
            continue
        assert (WEB / path.split("?")[0]).exists(), path


def test_one_cache_version_everywhere():
    index, sw, app = read("index.html"), read("sw.js"), read("app.js")
    versions = set(re.findall(r"\?v=(\d+)", index + sw + app))
    assert len(versions) == 1, versions
    assert f'palmyield-v{versions.pop()}' in sw


def test_chat_history_can_be_managed():
    app = read("app.js")
    for name in ["deleteChats", "renameChat", "starChat", "askDelete", 'chats: () =>']:
        assert name in app, name
    assert "This can't be undone." in app  # deleting always asks first


def test_ai_never_cached_offline():
    assert "generateContent" in read("sw.js")


def test_chatbot_can_answer_soil_ph_and_rainfall():
    """The client asked about the best soil pH and rainfall vs yield; the app data must carry those results."""
    d = json.loads(read("data/app.json"))
    rel = {r["key"]: r for r in d["relations"]}
    for key in ("soil_ph", "rainfall_prior_90d_mm", "water_deficit_prior_90d_mm", "soil_moisture_pct", "flooding_days"):
        r = rel[key]
        assert r["bins"] and r["best"]["gap"] >= r["worst"]["gap"]
    assert len(d["rain_lags"]) == 4
    assert "soil_ph" in d["blocks"][0]["signals"]


def test_knowledge_base_is_loaded_and_sourced():
    index, sw, engine, kb = read("index.html"), read("sw.js"), read("engine.js"), read("knowledge.js")
    assert index.index("knowledge.js") < index.index("engine.js")  # engine uses window.PYK
    assert "knowledge.js" in sw
    assert "KNOWLEDGE" in engine and "rel_soil_ph" in engine
    for note in ("soil_ph", "rainfall", "rain_lag", "leaf_nutrients", "waterlogging"):
        assert f'id: "{note}"' in kb
    assert kb.count("sources: [") == kb.count('{ id: "')  # every note cites a source


# ---------- Chatbot: 20 client-style questions must never get "I don't know" (Li Kai) ----------
CLIENT_QUESTIONS = [
    "Which blocks lose the most money?",
    "Best soil pH for Telong estate?",
    "What if we fix drains in EST001-D01-B01?",
    "Why did yield drop this cycle?",
    "What conditions give max yield for block EST001-D01-B01?",
    "Why is EST001-D01-B01 low?",
    "What if pH is 5.0 and drains are fixed in EST001-D01-B01?",
    "What should Telong fix first?",
    "What are the best conditions for maximum yield?",
    "Brief me on this cycle",
    "Which blocks will under-perform next cycle?",
    "What should we fix first, and what is it worth?",
    "Which estate needs the most attention?",
    "What is the best soil pH for our blocks?",
    "Does rainfall affect yield two cycles later?",
    "Tell me about EST005-D08-B01",
    "How accurate is the forecast?",
    "Is fertilizer working?",
    "How do we fix poor road access?",
    "Which blocks are too wet or flood?",
]
NO_ANSWER = ["i don't know", "i do not know", "could not find", "not sure", "try asking about"]


def _browser():
    for name in ("google-chrome", "chromium", "chromium-browser", "chrome", "msedge"):
        if shutil.which(name):
            return shutil.which(name)
    for p in (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Google\Chrome\Application\chrome.exe"):
        if os.path.exists(p):
            return p
    return None


def run_engine(questions, tmp_path):
    """Answer questions with the real engine.js in a headless browser (Chrome on CI, Edge or Chrome locally)."""
    exe = _browser()
    if not exe:
        pytest.skip("no Chrome or Edge to run the web engine")
    page = tmp_path / "harness.html"
    page.write_text(
        "<!doctype html><meta charset=utf-8><pre id=out>pending</pre>"
        f"<script>window.D={read('data/app.json')};window.QS={json.dumps(questions)};</script>"
        f'<script src="{(WEB / "knowledge.js").as_uri()}"></script><script src="{(WEB / "engine.js").as_uri()}"></script>'
        "<script>try{const S=PY.scope(D,'',D.meta.price);"
        "document.getElementById('out').textContent=JSON.stringify(QS.map(q=>{const a=PY.answer(D,S,q);"
        "return {q,text:a.text,fallback:!!a.fallback,topic:a.topic||'',follow:PY.followUps(q,a.chart,D,S,a.topic)}}));}"
        "catch(e){document.getElementById('out').textContent='ERROR '+e.stack}</script>", encoding="utf-8")
    res = subprocess.run([exe, "--headless=new", "--disable-gpu", "--no-sandbox", "--allow-file-access-from-files", f"--user-data-dir={tmp_path / 'profile'}",
                          "--virtual-time-budget=10000", "--dump-dom", page.as_uri()], capture_output=True, text=True, encoding="utf-8", timeout=120)
    m = re.search(r'<pre id="out">(.*?)</pre>', res.stdout, re.S)
    assert m, res.stdout[-500:] + res.stderr[-500:]
    out = html.unescape(m.group(1))
    assert not out.startswith(("ERROR", "pending")), out[:800]
    return json.loads(out)


def test_twenty_client_questions_always_get_an_answer(tmp_path):
    answers = run_engine(CLIENT_QUESTIONS, tmp_path)
    assert len(CLIENT_QUESTIONS) == 20
    for a in answers:
        low = a["text"].lower()
        assert not a["fallback"], a["q"]
        assert len(a["text"]) > 80 and not any(w in low for w in NO_ANSWER), (a["q"], a["text"][:200])
        assert a["follow"], a["q"]  # every answer offers follow-up questions
    by = {a["q"]: a for a in answers}
    best = by["What conditions give max yield for block EST001-D01-B01?"]
    assert best["topic"] == "best" and "Soil pH" in best["text"] and "RM" in best["text"] and "Sources" in best["text"]
    why = by["Why is EST001-D01-B01 low?"]
    assert why["topic"] == "why" and "best range" in why["text"]
    assert by["What if we fix drains in EST001-D01-B01?"]["topic"] == "whatif"
    assert "Telong" in by["Best soil pH for Telong estate?"]["text"]
    assert by["What should Telong fix first?"]["topic"] == "estate"
    assert by["Which blocks lose the most money?"]["topic"] == "money"
    assert by["Why did yield drop this cycle?"]["topic"] == "drop"


def test_best_conditions_card_and_chat_records_are_wired():
    index, sw, app, ask = read("index.html"), read("sw.js"), read("app.js"), read("ask.js")
    assert index.index("engine.js") < index.index("opt.js") < index.index("app.js") and "opt.js" in sw
    assert "PYOPT.card(b, D)" in app
    assert "exportChats" in app and "Export CSV" in app and "...tags(msgs, D)" in ask  # chats tagged with block and estate, exported
    assert "STARTERS[ctx.role]" not in ask  # one set of starter questions for everyone
    d = json.loads(read("data/app.json"))
    o = d["optimal"]
    assert len(o["blocks"]) == len(d["blocks"])
    assert {f["key"] for f in o["factors"]} >= {"soil_ph", "soil_moisture_pct", "flooding_days", "leaf_k_pct"}
