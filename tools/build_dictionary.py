#!/usr/bin/env python3
"""Build the compact runtime dictionary for Fastmerkel.

Sources (tools/dicts):
  * davidak/wortliste (239k curated German words, GPL-3.0)
  * Jonny-exe/German-Words-Library 1.6M words (derived from Wiktionary)
  * creativecouple/all-the-german-words 1.68M words (Wiktionary + Letterpress)
  * LibreOffice de_DE_frami Hunspell stems (igerman98, GPL)

The output is web/assets/dictionary.js containing:
  - twin groups: words with the same remainder after their initial onset
  - decomposable real compound words ("anchors") in quality tiers
Everything is generated dynamically from these structures in the browser.
"""
from __future__ import annotations

import json
import os
import pickle
import random
import re
import time
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DICTS = ROOT / "tools" / "dicts"
CACHE = ROOT / "tools" / "cache"
OUT = ROOT / "web" / "assets" / "dictionary.js"

LETTER_RE = re.compile(r"^[A-Za-zÄÖÜäöüß]+$")
VOWELS = set("aeiouäöüy")

CURATED_PARTS = set(
    "mast ferkel fast merkel schopf kuss kopf schuss heide kraut kreide haut "
    "riesen wampe wiese rampe rost eimer ost nacht licht lacht nicht power "
    "shoppen shower poppen rücken lage lücken rage schaum baden baum schaden "
    "metro röhre retro möhre mu räne ru mäne".split()
)


def split_onset(word: str) -> tuple[str, str]:
    w = word.lower()
    if w.startswith("qu"):
        return "qu", w[2:]
    i = 0
    while i < len(w) and w[i] not in VOWELS:
        i += 1
    return w[:i], w[i:]


def load_sources() -> dict:
    CACHE.mkdir(parents=True, exist_ok=True)
    cache_file = CACHE / "sources.pkl"
    if cache_file.exists():
        print("loading source cache ...", flush=True)
        with cache_file.open("rb") as fh:
            return pickle.load(fh)

    t0 = time.time()
    david = [l.strip() for l in (DICTS / "davidak.txt").open(encoding="utf-8-sig", errors="replace") if l.strip()]
    jonny = json.load((DICTS / "jonny16.json").open(encoding="utf-8"))
    creative = json.load((DICTS / "creativecouple.json").open(encoding="utf-8"))
    lo = []
    first = True
    for line in (DICTS / "lo_frami.dic").open(encoding="latin-1", errors="replace"):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if first:
            first = False
            continue
        lo.append(line.split("/")[0])

    full: set[str] = set()
    cap: set[str] = set()
    for src in (david, jonny, creative, lo):
        for w in src:
            if LETTER_RE.match(w) and 3 <= len(w) <= 24:
                lw = w.lower()
                full.add(lw)
                if w[0].isupper():
                    cap.add(lw)
    david_lower = {w.lower() for w in david if LETTER_RE.match(w)}
    oldparts = set()
    for line in (ROOT / "list.txt").open(encoding="utf-8"):
        for part in line.strip().split(","):
            oldparts.add(part.lower())
    high = david_lower | oldparts | CURATED_PARTS
    data = {
        "full": full,
        "cap": cap,
        "david": david_lower,
        "old": oldparts,
        "curated": CURATED_PARTS,
        "high": high,
        "source_counts": {
            "davidak": len(david),
            "jonny": len(jonny),
            "creative": len(creative),
            "libreoffice": len(lo),
        },
    }
    with cache_file.open("wb") as fh:
        pickle.dump(data, fh)
    print(f"sources loaded in {time.time()-t0:.1f}s: {len(full)} unique words", flush=True)
    return data


def build_groups(src: dict) -> dict[str, list[str]]:
    t0 = time.time()
    full = src["full"]
    cap = src["cap"]
    high = src["high"]
    raw: dict[str, list[str]] = defaultdict(list)
    for w in full:
        if 3 <= len(w) <= 18:
            _, rem = split_onset(w)
            if len(rem) >= 2:
                raw[rem].append(w)
    groups: dict[str, list[str]] = {}
    for rem, words in raw.items():
        if len(words) < 2:
            continue
        out = []
        for w in sorted(words):
            text = w.capitalize() if w in cap else w
            if w in high:
                text += "!"
            out.append(text)
        groups[rem] = out
    print(f"groups built in {time.time()-t0:.1f}s: {len(groups)} groups, {sum(len(v) for v in groups.values())} words", flush=True)
    return groups


def build_anchors(src: dict, groups: dict[str, list[str]]) -> list[dict]:
    t0 = time.time()
    full = src["full"]
    cap = src["cap"]
    high = src["high"]
    anchors: list[dict] = []
    for w in cap:
        if not (6 <= len(w) <= 20):
            continue
        best = None
        for k in range(3, len(w) - 2):
            a, c = w[:k], w[k:]
            if a not in full or c not in full:
                continue
            _, rem_a = split_onset(a)
            _, rem_c = split_onset(c)
            ga = groups.get(rem_a)
            gc = groups.get(rem_c)
            has_a = bool(ga) and any(x.rstrip("!").lower() != a for x in ga)
            has_c = bool(gc) and any(x.rstrip("!").lower() != c for x in gc)
            if not (has_a or has_c):
                continue
            both = has_a and has_c
            score = 1.0
            if w in high:
                score += 4.0
            if a in high:
                score += 1.0
            if c in high:
                score += 1.0
            if a in cap:
                score += 0.5
            if both:
                score += 2.0
            if 6 <= len(w) <= 12:
                score += 1.5
            elif len(w) <= 15:
                score += 0.5
            if len(w) > 16:
                score -= 1.0
            if len(a) > 10 or len(c) > 10:
                score -= 0.5
            cand = {
                "w": w,
                "a": a,
                "c": c,
                "score": round(score, 2),
                "both": both,
                "hasA": has_a,
                "hasC": has_c,
                "high": w in high,
            }
            if best is None or score > best["score"]:
                best = cand
        if best:
            anchors.append(best)
    print(f"anchors built in {time.time()-t0:.1f}s: {len(anchors)} total", flush=True)
    return anchors


def select_anchors(anchors: list[dict]) -> dict[str, list[str]]:
    """Reduce to ~120k high-value anchors, split into quality tiers."""
    def tier(a: dict) -> int:
        if a["high"] and a["both"] and len(a["w"]) <= 15:
            return 0
        if a["both"] and len(a["w"]) <= 12:
            return 1
        if a["high"]:
            return 2
        if a["both"]:
            return 3
        return 4

    buckets: dict[int, list[dict]] = defaultdict(list)
    for a in anchors:
        buckets[tier(a)].append(a)
    for b in buckets.values():
        b.sort(key=lambda x: -x["score"])

    limits = {0: 40000, 1: 35000, 2: 30000, 3: 15000, 4: 5000}
    rng = random.Random(20261217)
    tiers: dict[str, list[str]] = {}
    for t in range(5):
        items = buckets.get(t, [])
        if len(items) > limits[t]:
            head = items[: limits[t] // 2]
            tail = items[limits[t] // 2 :]
            items = head + rng.sample(tail, limits[t] - len(head))
        # Sort by score descending so runtime can bias toward earlier entries.
        items.sort(key=lambda x: -x["score"])
        tiers[str(t)] = [f"{a['a']},{a['c']}" for a in items]
        print(f"tier {t}: {len(buckets.get(t, []))} available -> {len(items)} kept", flush=True)
    return tiers


def main() -> None:
    src = load_sources()
    CACHE.mkdir(parents=True, exist_ok=True)
    groups_file = CACHE / "groups.pkl"
    if groups_file.exists():
        print("loading groups cache ...", flush=True)
        with groups_file.open("rb") as fh:
            groups = pickle.load(fh)
    else:
        groups = build_groups(src)
        with groups_file.open("wb") as fh:
            pickle.dump(groups, fh)
    anchors_file = CACHE / "anchors.pkl"
    if anchors_file.exists():
        print("loading anchors cache ...", flush=True)
        with anchors_file.open("rb") as fh:
            anchors = pickle.load(fh)
    else:
        anchors = build_anchors(src, groups)
        with anchors_file.open("wb") as fh:
            pickle.dump(anchors, fh)
    tiers = select_anchors(anchors)
    payload = {
        "meta": {
            "dictionaryWords": len(src["full"]),
            "capitalizedWords": len(src["cap"]),
            "sourceCounts": src["source_counts"],
            "groups": len(groups),
            "groupWords": sum(len(v) for v in groups.values()),
            "anchors": sum(len(v) for v in tiers.values()),
        },
        "groups": groups,
        "anchors": tiers,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        "/* Auto-generated by tools/build_dictionary.py. Do not edit by hand. */\n"
        "window.FASTMERKEL_DICT = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    print(f"wrote {OUT} ({OUT.stat().st_size / 1024 / 1024:.2f} MB)", flush=True)
    print(json.dumps(payload["meta"], ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    main()
