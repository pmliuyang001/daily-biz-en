#!/usr/bin/env python3
"""把 ECDICT 全量 CSV 裁成适合离线打包的轻量词库 data/ecdict-lite.json。"""
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/tmp/ecdict.csv")
OUT = ROOT / "data" / "ecdict-lite.json"
FORMS_OUT = ROOT / "data" / "ecdict-forms.json"
LIMIT = 40000
FORMS_LIMIT = 20000

EXTRA = """
startup founder venture funding investor pitch runway valuation equity bootstrap
saas b2b b2c api mvp churn retention acquisition revenue profit margin cashflow
ai agent model llm prompt token inference training automation workflow
market customer product pricing growth strategy scale acquisition funnel
entrepreneurship business executive ceo cto board acquisition merger
freight broker shipment semiconductor chip embedded engineer architecture
concurrency asynchronous infrastructure latency throughput deployment
"""

VALID = re.compile(r"^[a-z][a-z'\-]*$")


def clean_translation(raw):
    lines = []
    for ln in re.split(r"\\n|\n", raw or ""):
        ln = re.sub(r"\[[^\]]*\]", "", ln).strip()
        ln = re.sub(r"^[^a-zA-Z\u4e00-\u9fff]+", "", ln)
        ln = re.sub(r"\s+", " ", ln)
        if ln:
            lines.append(ln)
        if len(lines) >= 2:
            break
    return "; ".join(lines)[:90]


def main():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    forms = {}
    with SRC.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            w = (r.get("word") or "").strip().lower()
            if not VALID.match(w):
                continue
            ex = r.get("exchange") or ""
            for part in ex.split("/"):
                if ":" not in part:
                    continue
                tag, val = part.split(":", 1)
                if tag in ("s", "d", "p", "i", "3", "r", "t", "1", "2"):
                    for frm in val.split(","):
                        frm = frm.strip().lower()
                        if VALID.match(frm) and frm != w:
                            forms.setdefault(frm, w)
            p = (r.get("phonetic") or "").strip()
            z = clean_translation(r.get("translation"))
            if not z:
                continue
            try:
                frq = int(r.get("frq") or 0)
            except ValueError:
                frq = 0
            try:
                bnc = int(r.get("bnc") or 0)
            except ValueError:
                bnc = 0
            cands = [x for x in (frq, bnc) if x > 0]
            rank = min(cands) if cands else 9999999
            rows.append((rank, w, p, z))

    rows.sort(key=lambda x: (0 if x[2] else 1, x[0]))
    out = {}
    for rank, w, p, z in rows[:LIMIT]:
        out[w] = {"p": "/" + p.strip("/") + "/" if p else "", "z": z, "f": rank}
    for w in EXTRA.split():
        if w not in out:
            for rank, rw, p, z in rows:
                if rw == w:
                    out[w] = {"p": "/" + p.strip("/") + "/" if p else "", "z": z, "f": rank}
                    break
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    rank_by_word = {w: rank for rank, w, _, _ in rows}
    form_out = {}
    for frm, base in forms.items():
        if frm in out:
            continue
        if base in out and rank_by_word.get(base, 9999999) <= FORMS_LIMIT:
            form_out[frm] = base
    for frm in ("am", "is", "are", "was", "were", "been", "being"):
        form_out.setdefault(frm, "be")
    FORMS_OUT.write_text(json.dumps(form_out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[dict] {len(out)} words, {OUT.stat().st_size / 1024:.0f} KB; {len(form_out)} forms, {FORMS_OUT.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
