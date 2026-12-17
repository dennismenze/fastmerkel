#!/usr/bin/env python3
"""Fetch lead images for all word halves from German Wikipedia.

The result is cached in tools/image_cache.json so the script can be re-run
or resumed at any time. Only the exact-title pageimage is used; this keeps
the number of API requests small and makes the resulting app fully offline-
capable after the image map has been generated.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE_FILE = ROOT / "tools" / "image_cache.json"
UA = "FastmerkelLocal/1.0 (https://www.dennismenze.de)"
API = "https://de.wikipedia.org/w/api.php"

# Additional query terms used for the curated classics.
CURATED_QUERIES = [
    "ferkel", "Angela Merkel", "Kuss", "kopfschuss", "Besenheide", "Geisha",
    "Sumō", "Skispringen", "Eimer", "Osterei", "Taschenlampe", "Lachen",
    "Einkaufszentrum", "Dusche", "Rücken", "Schwarzes Loch", "Schaumbad",
    "Baum", "U-Bahn", "Karotte", "Muränen", "Donaudelta",
]


def load_cache() -> dict:
    if CACHE_FILE.exists():
        try:
            return json.loads(CACHE_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_cache(cache: dict) -> None:
    CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")


def collect_terms() -> list[str]:
    terms: set[str] = set(CURATED_QUERIES)
    with (ROOT / "list.txt").open(encoding="utf-8") as fh:
        for line in fh:
            parts = line.strip().split(",")
            if len(parts) == 4:
                terms.update(p.lower() for p in parts)
    return sorted(terms)


def api_get(params: dict) -> dict:
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    return json.load(urllib.request.urlopen(req, timeout=40))


def fetch_batch(terms: list[str], retries: int = 5) -> dict[str, dict]:
    params = {
        "action": "query",
        "format": "json",
        "formatversion": "2",
        "prop": "pageimages|pageprops",
        "piprop": "thumbnail",
        "pithumbsize": "960",
        "titles": "|".join(terms),
        "redirects": "1",
    }
    for attempt in range(retries):
        try:
            data = api_get(params)
            break
        except urllib.error.HTTPError as exc:
            if exc.code == 429 or exc.code >= 500:
                wait = 5 * (attempt + 1)
                print(f"  HTTP {exc.code}, retrying in {wait}s ...", flush=True)
                time.sleep(wait)
                continue
            raise
        except Exception as exc:  # network hiccup
            wait = 3 * (attempt + 1)
            print(f"  {exc}, retrying in {wait}s ...", flush=True)
            time.sleep(wait)
    else:
        raise RuntimeError(f"Could not fetch batch: {terms[:3]}...")

    # Map the requested term (lowercase) to the final page title.
    by_title: dict[str, dict] = {}
    for page in data.get("query", {}).get("pages", []):
        by_title[page.get("title", "")] = page

    title_map: dict[str, str] = {t.lower(): t for t in terms}
    for item in data.get("query", {}).get("normalized", []):
        title_map[item["from"].lower()] = item["to"]
    for item in data.get("query", {}).get("redirects", []):
        for key, value in list(title_map.items()):
            if value == item["from"]:
                title_map[key] = item["to"]

    result: dict[str, dict] = {}
    for term in terms:
        final_title = title_map.get(term.lower(), term)
        page = by_title.get(final_title)
        if not page or "missing" in page:
            result[term.lower()] = {"missing": True}
            continue
        if "disambiguation" in page.get("pageprops", {}):
            result[term.lower()] = {"disambiguation": True}
            continue
        thumb = page.get("thumbnail")
        if not thumb or not thumb.get("source"):
            result[term.lower()] = {"noimage": True, "page": page.get("title")}
            continue
        result[term.lower()] = {
            "u": thumb["source"].split("?")[0],
            "w": thumb.get("width"),
            "h": thumb.get("height"),
            "p": page.get("title"),
            "a": "https://de.wikipedia.org/wiki/" + urllib.parse.quote(page.get("title", "").replace(" ", "_")),
        }
    return result


def main() -> None:
    terms = collect_terms()
    cache = load_cache()
    todo = [t for t in terms if t.lower() not in cache]
    print(f"{len(terms)} terms, {len(cache)} cached, {len(todo)} to fetch")
    batch_size = 50
    for idx in range(0, len(todo), batch_size):
        batch = todo[idx:idx + batch_size]
        print(f"Fetching {idx + 1}-{idx + len(batch)} / {len(todo)}", flush=True)
        cache.update(fetch_batch(batch))
        save_cache(cache)
        if idx + batch_size < len(todo):
            time.sleep(0.8)
    print("Done.")


if __name__ == "__main__":
    main()
