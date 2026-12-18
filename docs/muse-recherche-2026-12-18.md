# Muse-Recherche 2026-12-18

Repo-Stand: letzter substanzieller Commit 17.12.2026. Neuigkeitsprüfung: kein Treffer für `manifest`, `serviceWorker`, `navigator.share` im Repo.

## 1. Installierbar (PWA-Manifest) + teilbare Paar-Links
- Manifest mit name/short_name, 192/512-Icons, start_url, display standalone verlinken; Service Worker ist für Installierbarkeit in Chromium nicht nötig, nur für Offline. Quelle: https://progressivewebapps.com/fundamentals/installability/
- Paar in URL kodieren (?paar=...) + Web Share API, damit ein gefundenes Paar als Link/Karte teilbar ist statt nur Screenshot. Nutzen: Verbreitung über die Community-Liste hinaus; Aufwand klein (Manifest+Icons, URL-Parsing beim Start, Teilen-Button mit Clipboard-Fallback).
- Moat: kuratiertes Wörterbuch (ca. 1,73 Mio. Formen), Lautgleichheits-Regeln, Inhaltsfilter und wachsende Community-Stimmen sind der verteidigbare Teil, nicht der Generator allein.

## 2. Platzierung: itch.io (HTML5)
- itch.io nimmt beliebige HTML/JS/CSS-Projekte als ZIP mit index.html im Root, relative Pfade, max. 1.000 Dateien / 500 MB / 200 MB pro Datei; HTML5-Spiele nur Spenden, kein Verkauf. Quelle (Primär): https://itch.io/docs/creators/html5
- web/ erfüllt die Form bereits (index.html + assets). Vorher prüfen: absolute Pfade, Cover/Screenshots, AI-Disclosure-Feld.
- Rechte-Hinweis: historische Paarliste und „Gemischtes Doppel“ liegen bei den Rechteinhabern (README) – auf itch.io kostenlos lassen, Disclaimer wie im README übernehmen, keine Spenden aktiv bewerben, bis Rechtefrage geklärt ist.
