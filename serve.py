#!/usr/bin/env python3
"""Fastmerkel – local web server with live image search.

Serves the static app from ./web and provides one small JSON API:

    GET /api/image?q=<suchbegriff>

The image lookup searches German Wikipedia (article lead image, then article
search), falls back to Wikimedia Commons file search and finally to
Openverse (CC-licensed images from Wikimedia, Flickr and others). Every
result - including "nothing found" - is cached in tools/live_image_cache.json,
so repeated combinations do not trigger new requests. Temporary API errors
are never cached as "nothing found".

Start:  python serve.py            (opens the browser automatically)
        python serve.py --no-browser --port 8787
"""
from __future__ import annotations

import argparse
import html
import http.server
import json
import os
import re
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
CACHE_FILE = ROOT / "tools" / "live_image_cache.json"

UA = "FastmerkelLocal/1.0 (https://www.dennismenze.de)"
WIKI_API = "https://de.wikipedia.org/w/api.php"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"
OPENVERSE_API = "https://api.openverse.org/v1/images/"

MIN_REQUEST_GAP = 0.45          # seconds between outbound API requests
NEGATIVE_TTL = 14 * 24 * 3600   # retry "nothing found" after 14 days
HIT_TTL = 180 * 24 * 3600       # refresh positive hits after 180 days
MAX_TERM_LENGTH = 70


class RateLimited(Exception):
    pass


class ApiUnavailable(Exception):
    """Temporary upstream problem - must not be cached as 'nothing found'."""
    pass


def clean_term(term: str) -> str:
    term = re.sub(r"\s+", " ", str(term or "").strip().lower())
    return term[:MAX_TERM_LENGTH]


def strip_html(value: str) -> str:
    text = re.sub(r"<[^>]+>", " ", value or "")
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:120]


def acceptable_thumb(width, height) -> bool:
    try:
        w, h = int(width or 0), int(height or 0)
    except Exception:
        return True
    if w and h:
        ratio = w / h
        if w < 160 or h < 120 or ratio > 2.8 or ratio < 0.36:
            return False
    return True


class ImageResolver:
    """Live Wikipedia/Commons image lookup with a persistent disk cache."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.last_request = 0.0
        self.cache: dict[str, dict] = {}
        self._load_cache()

    # ------------------------------------------------------------------ cache
    def _load_cache(self) -> None:
        if not CACHE_FILE.exists():
            return
        try:
            data = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                self.cache = data
        except Exception as exc:  # corrupt cache: start fresh
            print(f"[cache] konnte {CACHE_FILE.name} nicht lesen: {exc}", flush=True)
            self.cache = {}

    def _save_cache(self) -> None:
        try:
            CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = CACHE_FILE.with_suffix(".json.tmp")
            tmp.write_text(
                json.dumps(self.cache, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            os.replace(tmp, CACHE_FILE)
        except Exception as exc:
            print(f"[cache] Schreibfehler: {exc}", flush=True)

    def stats(self) -> dict:
        hits = sum(1 for v in self.cache.values() if v.get("u"))
        return {"cached": len(self.cache), "hits": hits}

    # ------------------------------------------------------------------ public
    def resolve(self, term: str, force: bool = False) -> dict:
        key = clean_term(term)
        if not key or len(key) < 2 or not re.search(r"[a-zäöüß0-9]", key):
            return {"none": True}
        with self.lock:
            cached = self.cache.get(key)
            if cached and not force:
                age = time.time() - cached.get("t", 0)
                if cached.get("u") and age < HIT_TTL:
                    return self._public(cached)
                if cached.get("none") and age < NEGATIVE_TTL:
                    return {"none": True}
            try:
                entry = self._lookup(key)
            except RateLimited:
                if cached and cached.get("u"):
                    return self._public(cached)
                raise
            except Exception as exc:
                print(f"[image] Fehler bei '{key}': {exc}", flush=True)
                if cached and cached.get("u"):
                    return self._public(cached)
                return {"none": True, "transient": True}
            entry["t"] = int(time.time())
            self.cache[key] = entry
            self._save_cache()
            return self._public(entry)

    @staticmethod
    def _public(entry: dict) -> dict:
        if not entry.get("u"):
            return {"none": True}
        out = {"u": entry["u"], "p": entry.get("p", ""), "a": entry.get("a", "")}
        if entry.get("by"):
            out["by"] = entry["by"]
        if entry.get("src"):
            out["src"] = entry["src"]
        return out

    # ----------------------------------------------------------------- network
    def _throttle(self) -> None:
        wait = MIN_REQUEST_GAP - (time.time() - self.last_request)
        if wait > 0:
            time.sleep(wait)
        self.last_request = time.time()

    def _api_get(self, base: str, params: dict) -> dict:
        query = urllib.parse.urlencode(params)
        url = f"{base}?{query}"
        last_error: Exception | None = None
        for attempt in range(2):
            self._throttle()
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    data = json.load(resp)
                if isinstance(data, dict) and data.get("error"):
                    err = data["error"]
                    code = str(err.get("code", "")) if isinstance(err, dict) else str(err)
                    if attempt == 0:
                        time.sleep(1.2)
                        continue
                    raise ApiUnavailable(f"API-Fehler: {code}")
                return data
            except urllib.error.HTTPError as exc:
                last_error = exc
                if exc.code in (429, 500, 502, 503, 504) and attempt == 0:
                    time.sleep(2.0)
                    continue
                if exc.code == 429:
                    raise RateLimited() from exc
                raise
            except Exception as exc:
                last_error = exc
                if attempt == 0:
                    time.sleep(1.2)
                    continue
                raise
        raise last_error or RuntimeError("API request failed")

    # ------------------------------------------------------------------ lookup
    def _lookup(self, term: str) -> dict:
        entry = self._wiki_title(term)
        if entry:
            return entry
        entry = self._wiki_search(term)
        if entry:
            return entry
        transient = False
        try:
            entry = self._commons_search(term)
            if entry:
                return entry
        except RateLimited:
            raise
        except Exception as exc:
            transient = True
            print(f"[image] Commons-Suche fehlgeschlagen für '{term}': {exc}", flush=True)
        try:
            entry = self._openverse_search(term)
            if entry:
                return entry
        except Exception as exc:
            print(f"[image] Openverse-Suche fehlgeschlagen für '{term}': {exc}", flush=True)
        if transient:
            raise ApiUnavailable("Commons-Suche vorübergehend nicht erreichbar")
        return {"none": True}

    def _wiki_title(self, term: str) -> dict | None:
        data = self._api_get(WIKI_API, {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "redirects": "1",
            "prop": "pageimages|pageprops",
            "piprop": "thumbnail",
            "pithumbsize": "720",
            "titles": term,
        })
        pages = data.get("query", {}).get("pages", [])
        if not pages:
            return None
        page = pages[0]
        if "missing" in page or "invalid" in page:
            return None
        if "disambiguation" in page.get("pageprops", {}):
            return None
        thumb = page.get("thumbnail") or {}
        src = thumb.get("source", "")
        if not src or not acceptable_thumb(thumb.get("width"), thumb.get("height")):
            return None
        title = page.get("title", term)
        return {
            "u": src,
            "p": title,
            "a": "https://de.wikipedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_")),
            "src": "wiki",
        }

    def _wiki_search(self, term: str) -> dict | None:
        data = self._api_get(WIKI_API, {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "generator": "search",
            "gsrsearch": term,
            "gsrlimit": "6",
            "gsrnamespace": "0",
            "prop": "pageimages|pageprops",
            "piprop": "thumbnail",
            "pithumbsize": "720",
        })
        pages = data.get("query", {}).get("pages", [])
        pages.sort(key=lambda p: p.get("index", 99))
        term_l = term.lower()
        for page in pages:
            if "disambiguation" in page.get("pageprops", {}):
                continue
            title = page.get("title", "")
            title_l = title.lower()
            # Only accept results whose title actually relates to the term.
            if term_l not in title_l and title_l not in term_l:
                continue
            thumb = page.get("thumbnail") or {}
            src = thumb.get("source", "")
            if not src or not acceptable_thumb(thumb.get("width"), thumb.get("height")):
                continue
            return {
                "u": src,
                "p": title,
                "a": "https://de.wikipedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_")),
                "src": "wiki",
            }
        return None

    def _commons_search(self, term: str) -> dict | None:
        data = self._api_get(COMMONS_API, {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "generator": "search",
            "gsrsearch": f"{term} filetype:bitmap",
            "gsrnamespace": "6",
            "gsrlimit": "5",
            "prop": "imageinfo",
            "iiprop": "url|extmetadata",
            "iiurlwidth": "720",
        })
        pages = data.get("query", {}).get("pages", [])
        pages.sort(key=lambda p: p.get("index", 99))
        for page in pages:
            info = (page.get("imageinfo") or [{}])[0]
            url = info.get("thumburl") or info.get("url") or ""
            if not url:
                continue
            low = url.lower().split("?")[0]
            if low.endswith((".svg", ".pdf", ".djvu", ".tif", ".tiff", ".webm", ".ogv")):
                continue
            meta = info.get("extmetadata") or {}
            artist = strip_html((meta.get("Artist") or {}).get("value", ""))
            license_name = strip_html((meta.get("LicenseShortName") or {}).get("value", ""))
            parts = []
            if artist:
                parts.append(artist)
            if license_name:
                parts.append(license_name)
            by = " · ".join(parts)
            if by:
                by += " · Wikimedia Commons"
            else:
                by = "Wikimedia Commons"
            filename = page.get("title", "").replace("File:", "", 1)
            desc_url = info.get("descriptionurl") or (
                "https://commons.wikimedia.org/wiki/" + urllib.parse.quote(page.get("title", "").replace(" ", "_"))
            )
            return {
                "u": url,
                "p": filename,
                "a": desc_url,
                "by": by,
                "src": "commons",
            }
        return None

    def _openverse_search(self, term: str) -> dict | None:
        """Last-resort fallback: Openverse (CC images), one quick attempt."""
        self._throttle()
        url = OPENVERSE_API + "?" + urllib.parse.urlencode({"q": term, "page_size": "6"})
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.load(resp)
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                return None  # anonymous rate limit: just skip this source
            raise
        results = data.get("results") if isinstance(data, dict) else None
        if not isinstance(results, list):
            return None
        for item in results:
            if not isinstance(item, dict):
                continue
            img = item.get("thumbnail") or item.get("url") or ""
            if not img or not str(img).startswith(("http://", "https://")):
                continue
            if str(img).lower().split("?")[0].endswith((".svg", ".pdf", ".djvu", ".tif", ".tiff", ".webm", ".ogv")):
                continue
            if not acceptable_thumb(item.get("width"), item.get("height")):
                continue
            title = strip_html(str(item.get("title") or term))
            title = re.sub(r"^File:\s*", "", title) or term
            creator = strip_html(str(item.get("creator") or ""))
            lic = str(item.get("license") or "").strip()
            ver = str(item.get("license_version") or "").strip()
            lic_label = (lic + (" " + ver if ver else "")).strip().upper()
            source = str(item.get("source") or "").strip()
            parts = [creator[:80]] if creator else []
            if lic_label:
                parts.append(lic_label)
            if source:
                parts.append(source)
            by = " · ".join(parts)
            by = (by + " · Openverse") if by else "Openverse"
            landing = item.get("foreign_landing_url") or item.get("detail_url") or "https://openverse.org/"
            return {
                "u": str(img),
                "p": title[:110],
                "a": str(landing),
                "by": by,
                "src": "openverse",
            }
        return None


RESOLVER = ImageResolver()


class FastmerkelHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".webp": "image/webp",
        ".woff2": "font/woff2",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    def log_message(self, fmt, *args):
        if os.environ.get("FASTMERKEL_VERBOSE"):
            super().log_message(fmt, *args)

    def end_headers(self):
        if self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _send_json(self, payload: dict, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/image":
            query = urllib.parse.parse_qs(parsed.query)
            term = (query.get("q") or [""])[0]
            force = (query.get("force") or ["0"])[0] == "1"
            try:
                payload = RESOLVER.resolve(term, force=force)
            except RateLimited:
                self._send_json({"none": True, "error": "rate_limited"}, status=503)
                return
            self._send_json(payload)
            return
        if parsed.path == "/api/health":
            self._send_json({"ok": True, "cache": RESOLVER.stats()})
            return
        super().do_GET()


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def find_port(preferred: int) -> int:
    for port in range(preferred, preferred + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            try:
                sock.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError("Kein freier Port gefunden.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Fastmerkel lokaler Server")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    if not (WEB_DIR / "index.html").exists():
        print("Fehler: web/index.html nicht gefunden.", file=sys.stderr)
        sys.exit(1)

    port = find_port(args.port)
    url = f"http://127.0.0.1:{port}/"
    server = Server(("127.0.0.1", port), FastmerkelHandler)
    print("", flush=True)
    print("  Fastmerkel laeuft unter " + url, flush=True)
    print("  Bilder werden live bei Wikipedia, Commons & Openverse gesucht und lokal gecacht.", flush=True)
    print("  Beenden mit Strg+C.", flush=True)
    print("", flush=True)

    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nBeendet.", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
