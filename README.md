# Fastmerkel – Gemischtes Doppel & Schüttelreim-Generator

**Live im Browser:** https://dennismenze.github.io/fastmerkel/

Fastmerkel ist eine moderne Browser-App, die aus einem großen deutschen Wörterbuch
dynamisch neue **Gemischte Doppel** (Fastmerkel / Schüttelreime) erzeugt – mit
Memorykarten-Optik, 3D-Tilt, Flip-Animation und Live-Bildsuche.

> **Hinweis:** Fastmerkel ist ein inoffizielles Fan- und Hobbyprojekt. Es steht in
> keiner Verbindung zum **SZ Magazin**, zur **Süddeutschen Zeitung** oder zu den
> Autoren des ursprünglichen WordPress-Plugins. Alle Rechte an „Gemischtes Doppel“,
> den übernommenen klassischen Paaren, Namen und sonstigen Inhalten liegen bei den
> jeweiligen Rechteinhabern. Die Nutzung erfolgt ohne Gewähr.

## Funktionen

- **Zufall:** generiert laufend neue Paare aus echten Komposita (Anker-Modus) oder
  optional frei kombinierten Wörtern („Wilder Mix“).
- **Klassiker:** 11 kuratierte Klassiker mit passenden Bildqueries.
- **Favoriten:** Paare im Browser merken (`localStorage`), durchblättern und verwalten.
- **Suche:** in Klassikern, der alten Paarliste und dynamisch generierten Paaren.
- **Melden:** Paare lokal melden (z. B. „Kein echtes Wort / Unsinn“).
- **Bildsuche:** live über Wikipedia, Wikimedia Commons und Openverse, mit
  Browser-Cache und optionalem Server-Cache; bei fehlendem Bild typografischer
  Monogramm-Platzhalter. Bildnachweise und Lizenzen stehen auf der Kartenrückseite.
- **Memorykarten-Design:** weiße Ränder, Foto + Wort, 3D-Tilt, Karten-Flip.
- **Tastatur:** `Leertaste`/`N` neues Paar, `1`/`2` Karte umdrehen, `L` merken,
  `M` melden, `/` suchen, `I` Info, `Esc` schließen.

## Die Regel

Aus einem Wort aus zwei Teilen `A + C` werden die Anfangslaute (Onsets) getauscht:

```
Mast + ferkel  →  Fast + merkel
```

Allgemein: `A = o1 + r1`, `C = o2 + r2` → `W1 = o1 + r1 + o2 + r2`,
`W2 = o2 + r1 + o1 + r2`. Beide Wortteile tauschen also ihren Anfangslaute, der
Rest bleibt gleich. Im Anker-Modus ist `W1` ein echtes Kompositum aus dem
Wörterbuch; im Wild-Modus werden zwei Wörter frei kombiniert. Beide Teile des
Ergebnisses müssen als eigenständige Wörter im Wörterbuch existieren; Paare mit
geläufigen Wörtern werden bevorzugt.

## Wörterbuch

Das Wörterbuch wird aus vier freien Quellen gebaut (ca. 1,73 Mio. eindeutige
Wortformen):

- [davidak/wortliste](https://github.com/davidak/wortliste) (GPL-3.0)
- German-Words-Library (abgeleitet aus Wiktionary, CC BY-SA)
- all-the-german-words (Wiktionary + Letterpress, CC BY-SA)
- LibreOffice `de_DE_frami` / igerman98 Hunspell-Stämme (GPL)

Dazu kommen die Wortteile der historischen `list.txt` (113.773 Paare) als Referenz
und für die Suche. Die Rechte an dieser übernommenen Liste und an „Gemischtes
Doppel“ liegen bei den jeweiligen Rechteinhabern.

## Lokal starten

Voraussetzung: Python 3 (nur Standardbibliothek, kein PHP nötig).

**Windows:** `start-fastmerkel.cmd` doppelklicken – alternativ im Projektordner:

```powershell
python serve.py
```

Der Server öffnet automatisch `http://127.0.0.1:8787/`. Optionen:
`--port 8791` für einen anderen Port, `--no-browser` zum Starten ohne Browser.
Der lokale Server bietet zusätzlich einen Bild-Cache unter `/api/image`
(`tools/live_image_cache.json`).

**Statisches Hosting:** Der Ordner `web/` ist eine reine statische Website und
kann z. B. auf GitHub Pages, Netlify oder jedem Webserver ausgeliefert werden.
Ohne `/api/image` fragt die App Wikipedia, Wikimedia Commons und Openverse direkt
im Browser ab und cached die Ergebnisse lokal.

## Projektstruktur

```
web/                  statische Website (index.html, assets/, favicon.svg)
  assets/app.js       UI, Bildsuche, Favoriten, Suche, Modals
  assets/generator.js Paargenerator (Anker- und Wilder-Modus)
  assets/dictionary.js Wörterbuch-Payload (Reimgruppen + Anker)
  assets/data.js      Klassiker + historische Paarliste
  assets/images.js    vorberechnete Bildmap
  assets/styles.css   Memorykarten-Design
serve.py              lokaler Server + /api/image (Wikipedia/Commons/Openverse, Cache)
tools/                Build-Skripte und Bild-Cache
list.txt              historische Paarliste (Referenz)
.github/workflows/    GitHub-Pages-Deployment
```

Die Build-Skripte in `tools/` (`build_dictionary.py`, `build_data.py`) erzeugen
`dictionary.js`, `data.js` und `images.js` neu. Die großen Quell-Downloads unter
`tools/dicts/` und die Build-Caches sind nicht im Repository enthalten.

## Lizenz & Rechte

Der eigene Quellcode dieses Projekts steht unter der **MIT-Lizenz** (siehe
[`LICENSE`](LICENSE)). Diese Lizenz erstreckt sich **nicht** auf übernommene
Inhalte Dritter: Wörterbuchquellen, die historische Paarliste, klassische Paare
sowie Bilder und Texte von Wikipedia, Wikimedia Commons und Openverse unterliegen
den jeweiligen Lizenzen und Rechten der Urheber bzw. Rechteinhaber. „Gemischtes
Doppel“ und „Fastmerkel“ werden ohne Gewähr und ohne Anspruch auf Rechte Dritter
verwendet.
