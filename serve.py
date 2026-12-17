#!/usr/bin/env python3
"""Fastmerkel - tiny local web server.

The whole app is static (everything lives in ./web): the word list, the pair
generator and the image search all run in the browser. This script only
serves the files, so the app can be used offline-first on your own computer
without installing anything but Python.

Start:  python serve.py            (opens the browser automatically)
        python serve.py --no-browser --port 8787
"""
from __future__ import annotations

import argparse
import http.server
import os
import socket
import sys
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"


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
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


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
    print("  Bilder werden direkt im Browser bei Wikipedia, Commons & Openverse gesucht.", flush=True)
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
