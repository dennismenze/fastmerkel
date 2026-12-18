#!/usr/bin/env python3
"""Build the static data files for the Fastmerkel web app.

Reads ../list.txt and ../tools/image_cache.json (created by fetch_images.py)
and writes web/assets/data.js and web/assets/images.js. Pictures that failed the
content filter (tools/image_denylist.json, made by tools/audit_images.js) are left out.
"""
from __future__ import annotations

import json
import re
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web" / "assets"
CACHE_FILE = ROOT / "tools" / "image_cache.json"

# Hand-picked classics from the SZ column / game, with explicit image queries.
# Components follow the list.txt convention: Word1Left, word1right, Word2Left, word2right
CURATED = [
    ("Mast", "ferkel", "Fast", "merkel", "ferkel", "angela merkel"),
    ("Schopf", "kuss", "Kopf", "schuss", "kuss", "kopfschuss"),
    ("Heide", "kraut", "Kreide", "haut", "besenheide", "geisha"),
    ("Riesen", "wampe", "Wiesen", "rampe", "sumō", "skispringen"),
    ("Rost", "eimer", "Ost", "eimer", "eimer", "osterei"),
    ("Nacht", "licht", "Lacht", "nicht", "taschenlampe", "lachen"),
    ("Power", "shoppen", "Shower", "poppen", "einkaufszentrum", "dusche"),
    ("Rücken", "lage", "Lücken", "rage", "rücken", "schwarzes loch"),
    ("Schaum", "baden", "Baum", "schaden", "schaumbad", "baum"),
    ("Metro", "röhre", "Retro", "möhre", "u-bahn", "karotte"),
    ("Mu", "räne", "Ru", "mäne", "muränen", "donaudelta"),
]

# Better, curated photos that override the generic Wikipedia lead image.
CUSTOM_IMAGES = {
    "ferkel": {
        "u": "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a8/Baby_piglets.jpg/960px-Baby_piglets.jpg",
        "w": 960,
        "p": "Baby piglets.jpg",
        "a": "https://commons.wikimedia.org/wiki/File:Baby_piglets.jpg",
        "by": "Scott Bauer, U.S. Department of Agriculture (Public domain)",
    },
    "kopfschuss": {
        "u": "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bb/Man_in_blue_suit%2C_finger_gun_gesture_at_viewer.jpg/960px-Man_in_blue_suit%2C_finger_gun_gesture_at_viewer.jpg",
        "w": 960,
        "p": "Man in blue suit, finger gun gesture at viewer.jpg",
        "a": "https://commons.wikimedia.org/wiki/File:Man_in_blue_suit,_finger_gun_gesture_at_viewer.jpg",
        "by": "Katusali (CC BY-SA 4.0)",
    },
}


def read_pairs() -> list[tuple[str, str, str, str]]:
    pairs: list[tuple[str, str, str, str]] = []
    seen: set[tuple[str, ...]] = set()
    # First the curated classics, then the full generated list.
    for w1l, w1r, w2l, w2r, _, _ in CURATED:
        key = (w1l.lower(), w1r.lower(), w2l.lower(), w2r.lower())
        if key not in seen:
            seen.add(key)
            pairs.append((w1l, w1r, w2l, w2r))
    with (ROOT / "list.txt").open(encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            parts = line.split(",")
            if len(parts) != 4:
                continue
            key = tuple(p.lower() for p in parts)
            if key in seen:
                continue
            seen.add(key)
            pairs.append((parts[0], parts[1], parts[2], parts[3]))
    return pairs


def load_denylist() -> set[str]:
    """Terms whose picture failed the content filter (see tools/audit_images.js)."""
    path = ROOT / "tools" / "image_denylist.json"
    if not path.exists():
        return set()
    return set(json.loads(path.read_text(encoding="utf-8")).get("flagged", {}))


def build_images() -> dict[str, dict]:
    cache = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
    deny = load_denylist()
    images: dict[str, dict] = {}
    for term, entry in cache.items():
        if term in deny:
            continue
        if not isinstance(entry, dict) or not entry.get("u"):
            continue
        url = entry["u"]
        if url.lower().endswith(".svg") or ".svg/" in url.lower():
            continue
        w = entry.get("w") or 0
        h = entry.get("h") or 0
        if w and h:
            ratio = w / h
            if w < 180 or h < 140 or ratio > 2.8 or ratio < 0.35:
                continue
        images[term] = {
            "u": url,
            "p": entry.get("p") or term,
            "a": entry.get("a") or "",
        }
    # Curated overrides win - unless the term is on the denylist.
    images.update({t: e for t, e in CUSTOM_IMAGES.items() if t not in deny})
    return dict(sorted(images.items()))


def js_string(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def main() -> None:
    WEB.mkdir(parents=True, exist_ok=True)
    pairs = read_pairs()
    curated_count = len(CURATED)
    raw = "\n".join(",".join(p) for p in pairs)
    data = {
        "generated": date.today().isoformat(),
        "curatedCount": curated_count,
        "count": len(pairs),
        "raw": raw,
        "curated": [{"q1": c[4], "q2": c[5]} for c in CURATED],
    }
    data_js = (
        "/* Auto-generated by tools/build_data.py. Do not edit by hand. */\n"
        "window.FASTMERKEL_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n"
    )
    (WEB / "data.js").write_text(data_js, encoding="utf-8")

    images = build_images()
    images_js = (
        "/* Auto-generated by tools/build_data.py. Do not edit by hand. */\n"
        "window.FASTMERKEL_IMAGES = " + json.dumps(images, ensure_ascii=False, separators=(",", ":")) + ";\n"
    )
    (WEB / "images.js").write_text(images_js, encoding="utf-8")

    print(f"pairs: {len(pairs)} (curated: {curated_count})")
    print(f"images: {len(images)} of {len(json.loads(CACHE_FILE.read_text(encoding='utf-8')))} cached terms")
    print(f"data.js: {(WEB / 'data.js').stat().st_size / 1024:.0f} KB")
    print(f"images.js: {(WEB / 'images.js').stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
