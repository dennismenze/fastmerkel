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

Word flags inside the twin groups (suffix on the word):
    "!!!"  German everyday word  (wordfreq: common in German and clearly more
           German than English, e.g. "Wahn" but not the English-looking "Wan")
    "!!"   broadly attested in the dictionaries
    "!"    high-quality word (davidak/wortliste, old list, classics)
The generator uses these flags to prefer well known words and, among
phonetically equal spellings, the common one (Planwagen -> Wahnplagen).

Content filter: the word lists live in web/assets/safety.js (single source of
truth, also used by the browser). They are read through Node, so Node.js must
be installed to rebuild the dictionary.

Requires:  pip install wordfreq   (and Node.js)
"""
from __future__ import annotations

import json
import os
import pickle
import random
import re
import subprocess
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


_SAFETY: dict | None = None


def _safety() -> dict:
    """Word filter lists from web/assets/safety.js (same rules as in the browser)."""
    global _SAFETY
    if _SAFETY is None:
        code = ("const s=require('./web/assets/safety.js');"
                "console.log(JSON.stringify({stems:s.STEMS,exact:s.EXACT,exceptions:s.EXCEPTIONS}))")
        out = subprocess.run(["node", "-e", code], cwd=ROOT, capture_output=True, text=True,
                             encoding="utf-8", check=True).stdout
        data = json.loads(out)
        stems = [("^" + re.escape(x[1:])) if x.startswith("^") else re.escape(x) for x in data["stems"]]
        _SAFETY = {
            "stem": re.compile("|".join(stems)),
            "exception": re.compile("|".join(re.escape(x) for x in data["exceptions"])),
            "exact": set(data["exact"]),
        }
    return _SAFETY


def is_blocked_word(word: str) -> bool:
    w = word.lower().replace("ß", "ss")
    if not w:
        return False
    safety = _safety()
    if w in safety["exact"]:
        return True
    return bool(safety["stem"].search(safety["exception"].sub("#", w)))


_FREQ_CACHE = CACHE / "freq.pkl"
_freq: dict[str, tuple[float, float]] | None = None


def freq_pair(word: str) -> tuple[float, float]:
    """(German Zipf, English Zipf) frequency of a lowercase word."""
    global _freq
    from wordfreq import zipf_frequency

    if _freq is None:
        _freq = {}
        if _FREQ_CACHE.exists():
            with _FREQ_CACHE.open("rb") as fh:
                _freq = pickle.load(fh)
    hit = _freq.get(word)
    if hit is None:
        hit = (round(zipf_frequency(word, "de"), 2), round(zipf_frequency(word, "en"), 2))
        _freq[word] = hit
    return hit


def save_freq() -> None:
    if _freq is not None:
        CACHE.mkdir(parents=True, exist_ok=True)
        with _FREQ_CACHE.open("wb") as fh:
            pickle.dump(_freq, fh)


def is_german_common(word: str, core: set[str]) -> bool:
    """Clearly German and reasonably common (not an English word or a rare name)."""
    zde, zen = freq_pair(word)
    if zde >= 3.0 and zde - zen >= 0.3:
        return True
    return zde >= 4.0 and zde - zen >= -0.8 and word in core


def is_english_like(word: str) -> bool:
    """More at home in English than in German (Turkey, Monkey, Rodney ...)."""
    zde, zen = freq_pair(word)
    return zen >= 2.5 and zen > zde + 0.2


def compute_core(high: set[str], old: set[str], curated: set[str]) -> set[str]:
    """Words that are both 'high' quality and broadly attested.

    Coverage counts how many of the four dictionary sources contain the word;
    membership in the historical list and the curated classics adds a bonus.
    These words are preferred when picking homophone spellings (e.g. Wahn
    instead of Wan, or Fuchs instead of Fux).
    """
    sources = []
    dav = set()
    for w in (DICTS / "davidak.txt").read_text(encoding="utf-8-sig", errors="replace").splitlines():
        w = w.strip()
        if LETTER_RE.match(w):
            dav.add(w.lower())
    sources.append(dav)
    for name in ("jonny16.json", "creativecouple.json"):
        raw = json.load((DICTS / name).open(encoding="utf-8"))
        sources.append({w.lower() for w in raw if isinstance(w, str) and LETTER_RE.match(w)})
    lo = set()
    first = True
    for line in (DICTS / "lo_frami.dic").open(encoding="latin-1", errors="replace"):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if first:
            first = False
            continue
        w = line.split("/")[0].strip()
        if LETTER_RE.match(w):
            lo.add(w.lower())
    sources.append(lo)
    coverage: dict[str, int] = defaultdict(int)
    for words in sources:
        for w in words:
            coverage[w] += 1
    core = set()
    for w in high:
        score = coverage.get(w, 0) + (1 if w in old else 0) + (2 if w in curated else 0)
        if score >= 3:
            core.add(w)
    return core


def load_sources() -> dict:
    CACHE.mkdir(parents=True, exist_ok=True)
    cache_file = CACHE / "sources.pkl"
    if cache_file.exists():
        print("loading source cache ...", flush=True)
        with cache_file.open("rb") as fh:
            data = pickle.load(fh)
        if "core" not in data:
            print("computing word prevalence ...", flush=True)
            data["core"] = compute_core(data["high"], data["old"], data["curated"])
            with cache_file.open("wb") as fh:
                pickle.dump(data, fh)
        return data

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
        "core": compute_core(high, oldparts, CURATED_PARTS),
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
    core = src["core"]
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
            if w in high and is_german_common(w, core):
                text += "!!!"  # German everyday word
            elif w in core:
                text += "!!"   # high quality and broadly attested
            elif w in high:
                text += "!"    # high quality
            out.append(text)
        groups[rem] = out
    save_freq()
    print(f"groups built in {time.time()-t0:.1f}s: {len(groups)} groups, {sum(len(v) for v in groups.values())} words", flush=True)
    return groups


def phonetic_key(value: str) -> str:
    """Python port of phoneticKey() in web/assets/generator.js - keep in sync."""
    s = (value or "").lower()
    if not s:
        return ""
    s = s.replace("ph", "f").replace("th", "t").replace("dt", "t").replace("ß", "ss")
    s = re.sub(r"([aeiouäöüy])h", r"\1", s)
    for src_, dst in (("ei", "\ue000"), ("ey", "\ue000"), ("ay", "\ue000"), ("ai", "\ue000")):
        s = s.replace(src_, dst)
    s = s.replace("eu", "\ue001").replace("äu", "\ue001")
    s = s.replace("ie", "i")
    s = s.replace("aa", "a").replace("ee", "e").replace("oo", "o")
    s = s.replace("chs", "ks").replace("x", "ks")
    s = s.replace("\ue000", "ai").replace("\ue001", "oi")
    last = s[-1:]
    if last == "d":
        s = s[:-1] + "t"
    elif last == "b":
        s = s[:-1] + "p"
    elif last == "g":
        s = s[:-1] + "k"
    return s


RANK_COMMON = 3
RANK_CORE = 2
TRIPLE_RE = re.compile(r"(.)\1\1")


class SoundIndex:
    """Python port of the generator's sound lookup (homophone-aware)."""

    def __init__(self, groups: dict[str, list[str]]) -> None:
        self.table: dict[str, dict[str, list[tuple[str, str, int, bool]]]] = defaultdict(lambda: defaultdict(list))
        for rem, entries in groups.items():
            key = phonetic_key(rem)
            for enc in entries:
                raw = enc.rstrip("!")
                if not raw:
                    continue
                rank = min(len(enc) - len(raw), RANK_COMMON)
                low = raw.lower()
                self.table[key][split_onset(low)[0]].append((low, rem, rank, raw[0].isupper()))

    def sound_word(self, onset: str, rem: str) -> tuple[str, int, bool] | None:
        by_onset = self.table.get(phonetic_key(rem))
        if not by_onset:
            return None
        arr = by_onset.get(onset)
        if not arr:
            return None
        exact = None
        alt = None
        for word, wrem, rank, noun in arr:
            if wrem == rem:
                exact = (word, rank, noun)
            elif rank >= RANK_COMMON and noun:
                key = (abs(len(wrem) - len(rem)), len(word), word)
                if alt is None or key < alt[0]:
                    alt = (key, word, rank, noun)
        if exact and exact[1] >= RANK_CORE:
            return exact
        if alt:
            return (alt[1], alt[2], alt[3])
        return exact


def pair_class(rank1: int, rank2: int) -> int:
    weakest = min(rank1, rank2)
    if weakest >= RANK_COMMON:
        return 0
    if weakest >= RANK_CORE:
        return 1
    return 2 if weakest >= 1 else 3


def reasonable(a: str, c: str, a2: str, c2: str) -> bool:
    w1, w2 = a + c, a2 + c2
    if w1 == w2 or len(w1) < 5 or len(w2) < 5 or len(w1) > 22 or len(w2) > 22:
        return False
    if any(len(x) > 13 for x in (a, c, a2, c2)):
        return False
    if TRIPLE_RE.search(w1) or TRIPLE_RE.search(w2):
        return False
    return not any(is_blocked_word(x) for x in (w1, w2, a, c, a2, c2))


def build_anchors(src: dict, groups: dict[str, list[str]]) -> list[dict]:
    """Real compounds whose onset swap gives two real words (checked here)."""
    t0 = time.time()
    full = src["full"]
    cap = src["cap"]
    high = src["high"]
    sounds = SoundIndex(groups)
    anchors: list[dict] = []
    for w in cap:
        if not (6 <= len(w) <= 20):
            continue
        best = None
        for k in range(3, len(w) - 2):
            a, c = w[:k], w[k:]
            if a not in full or c not in full:
                continue
            o1, r1 = split_onset(a)
            o2, r2 = split_onset(c)
            if o1 == o2 or not r1 or not r2 or phonetic_key(r1) == phonetic_key(r2):
                continue
            sw1 = sounds.sound_word(o2, r1)
            if not sw1:
                continue
            sw2 = sounds.sound_word(o1, r2)
            if not sw2:
                continue
            if not reasonable(a, c, sw1[0], sw2[0]):
                continue
            cls = pair_class(sw1[1], sw2[1])
            score = 1.0
            # Compounds are noun + noun: prefer pairs whose swapped words are nouns too.
            score += 1.5 * (int(sw1[2]) + int(sw2[2]))
            if w in high:
                score += 4.0
            if a in high:
                score += 1.0
            if c in high:
                score += 1.0
            if a in cap:
                score += 0.5
            if 6 <= len(w) <= 12:
                score += 1.5
            elif len(w) <= 15:
                score += 0.5
            if len(w) > 16:
                score -= 1.0
            if len(a) > 10 or len(c) > 10:
                score -= 0.5
            cand = {"w": w, "a": a, "c": c, "cls": cls, "score": round(score, 2), "high": w in high}
            if best is None or (cls, -score) < (best["cls"], -best["score"]):
                best = cand
        if best:
            anchors.append(best)
    print(f"anchors built in {time.time()-t0:.1f}s: {len(anchors)} compounds with a valid pair", flush=True)
    return anchors


def select_anchors(anchors: list[dict]) -> dict[str, list[str]]:
    """Filter English-looking words, then keep the best anchors per quality class.

    The tier of an anchor equals the quality class of its pair (0 = both
    swapped words are German everyday words ... 3 = rarer dictionary words).
    """
    t0 = time.time()
    kept: list[dict] = []
    english = 0
    for a in anchors:
        if is_english_like(a["w"]):
            english += 1
            continue
        zde, _ = freq_pair(a["w"])
        # Well-known compounds are shown more often than obscure ones.
        a["score"] = round(a["score"] + max(0.0, min(zde - 2.0, 3.0)) * 0.8, 2)
        kept.append(a)
    save_freq()
    print(f"anchor filter: dropped {english} English-looking words, {len(kept)} left ({time.time()-t0:.1f}s)", flush=True)

    buckets: dict[int, list[dict]] = defaultdict(list)
    for a in kept:
        buckets[a["cls"]].append(a)
    for b in buckets.values():
        b.sort(key=lambda x: -x["score"])

    limits = {0: 40000, 1: 40000, 2: 30000, 3: 20000}
    rng = random.Random(20261217)
    tiers: dict[str, list[str]] = {}
    for t in range(4):
        items = buckets.get(t, [])
        available = len(items)
        if len(items) > limits[t]:
            head = items[: limits[t] // 2]
            tail = items[limits[t] // 2 :]
            items = head + rng.sample(tail, limits[t] - len(head))
        items.sort(key=lambda x: -x["score"])
        tiers[str(t)] = [f"{a['a']},{a['c']}" for a in items]
        print(f"tier {t}: {available} available -> {len(items)} kept", flush=True)
    return tiers


def main() -> None:
    src = load_sources()
    CACHE.mkdir(parents=True, exist_ok=True)
    groups_file = CACHE / "groups_v3.pkl"
    if groups_file.exists():
        print("loading groups cache ...", flush=True)
        with groups_file.open("rb") as fh:
            groups = pickle.load(fh)
    else:
        groups = build_groups(src)
        with groups_file.open("wb") as fh:
            pickle.dump(groups, fh)
    before = sum(len(v) for v in groups.values())
    filtered = {}
    for rem, words in groups.items():
        kept = [w for w in words if not is_blocked_word(w.rstrip("!"))]
        if len(kept) >= 2:
            filtered[rem] = kept
    groups = filtered
    print(f"content filter: {before - sum(len(v) for v in groups.values())} words removed from the groups", flush=True)
    anchors_file = CACHE / "anchors_v3.pkl"
    if anchors_file.exists():
        print("loading anchors cache ...", flush=True)
        with anchors_file.open("rb") as fh:
            anchors = pickle.load(fh)
    else:
        anchors = build_anchors(src, groups)
        with anchors_file.open("wb") as fh:
            pickle.dump(anchors, fh)
    tiers = select_anchors(anchors)
    commons = sum(1 for words in groups.values() for w in words if w.endswith("!!!"))
    payload = {
        "meta": {
            "dictionaryWords": len(src["full"]),
            "capitalizedWords": len(src["cap"]),
            "sourceCounts": src["source_counts"],
            "groups": len(groups),
            "groupWords": sum(len(v) for v in groups.values()),
            "coreWords": len(src["core"]),
            "commonWords": commons,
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
