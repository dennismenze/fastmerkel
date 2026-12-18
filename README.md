# Fastmerkel – Gemischtes Doppel & Schüttelreim-Generator

**Live im Browser:** https://dennismenze.github.io/fastmerkel/

Fastmerkel ist eine moderne Browser-App, die aus einem großen deutschen Wörterbuch
dynamisch neue **Gemischte Doppel** (Fastmerkel / Schüttelreime) erzeugt – mit
Memorykarten-Optik, 3D-Tilt, Flip-Animation, Live-Bildsuche und einer
Community-Liste der beliebtesten Paare.

> **Hinweis:** Fastmerkel ist ein inoffizielles Fan- und Hobbyprojekt. Es steht in
> keiner Verbindung zum **SZ Magazin** oder zur **Süddeutschen Zeitung**. Alle Rechte
> an „Gemischtes Doppel“, den übernommenen klassischen Paaren, Namen und sonstigen
> Inhalten liegen bei den jeweiligen Rechteinhabern. Die Nutzung erfolgt ohne Gewähr.

## Funktionen

- **Zufall:** generiert laufend neue Paare aus echten Komposita. Mit dem Schalter
  **Wilder Mix** in der „Modus“-Leiste *über* den Karten (bewusst weit weg von
  „Merken“) werden stattdessen zwei Alltagswörter frei kombiniert.
- **Klassiker:** kuratierte Klassiker mit passenden Bildqueries (der Inhaltsfilter
  nimmt anstößige und politische Paare heraus, derzeit bleiben 8 übrig).
- **Community:** alle Paare, die andere gemerkt haben – sortiert nach Merkern
  (oder nach Neuheit). Mit dem Herz merkst du sie dir ebenfalls. Siehe unten.
- **Favoriten:** Paare im Browser merken (`localStorage`), durchblättern, verwalten.
- **Suche:** in Klassikern, der alten Paarliste und dynamisch erzeugten Paaren –
  auch über die Schreibweise des Klangs („wanplagen“ findet „Wahnplagen“).
- **Melden:** Paare lokal melden (z. B. „Kein echtes Wort / Unsinn“).
- **Bildsuche:** zuerst für das **ganze zusammengesetzte Wort** („Baumring“), nur
  wenn es dazu nichts gibt für den zweiten Wortteil („Ring“). Quellen: Wikipedia,
  Wikimedia Commons, Openverse. Bilder werden in passenden Wikimedia-Größen
  geladen und lokal gecacht. Bildnachweise stehen auf der Kartenrückseite.
- **Inhaltsfilter ohne KI:** sexuelle, vulgäre, gewalttätige und ekelerregende Wörter
  sowie Politisches (Politiker, Parteien, Wahlen …) tauchen bei Zufall, Suche,
  Klassikern und Community nicht auf; bei Bildern gelten zusätzliche Regeln. Siehe
  unten.
- **Memorykarten-Design:** weiße Ränder, Foto + Wort, 3D-Tilt, Karten-Flip.
- **Tastatur:** `Leertaste`/`N` neues Paar, `1`/`2` Karte umdrehen, `L` merken,
  `M` melden, `/` suchen, `I` Info, `Esc` schließen.

## Die Regel – es zählt der Klang

Aus einem Wort aus zwei Teilen `A + C` werden die Anfangslaute (Onsets) getauscht:

```
Nacht + licht   →   Lacht + nicht
```

(Der Name „Fastmerkel“ stammt aus einem Klassiker der SZ-Rubrik „Gemischtes Doppel“.)

Allgemein: `A = o1 + r1`, `C = o2 + r2`, `W1 = o1 r1 o2 r2`, `W2 = o2 r1 o1 r2`.
Beide Wortteile tauschen ihren Anfangslaut, der Rest bleibt gleich. Beide Teile des
Ergebnisses müssen eigenständige, echte Wörter sein.

**Lautgleiche Schreibweisen zählen.** Aus `Plan + Wagen` wird nicht „Wan + Plagen“,
sondern `Wahn + Plagen`: Das *a* in „Plan“ ist lang, also schreibt man es wie in
„Wahn“. Zugelassen sind Dehnungs-h, `aa`/`ee`/`oo`, `ie`/`i`, `ei`/`ai`/`ey`,
`eu`/`äu`, `ph`/`f`, `th`/`t`, `x`/`chs` und Auslautverhärtung (`d`/`t`, `b`/`p`,
`g`/`k`) – aber nur, wenn die gewählte Schreibweise ein geläufiges deutsches
Substantiv ist und die wörtliche Schreibweise kein gut belegtes Wort. Bei solchen
Paaren steht über den Karten, was angepasst wurde („lautgleich: „Wan“ → „Wahn““).
Auch die alte Paarliste (`list.txt`) enthält solche Schreibvarianten.

Paare, deren Teile gleiche Reste haben (`Auf + Lauf`), werden ausgelassen, weil sich
dabei nur die Reihenfolge der Teile ändern würde.

## Inhaltsfilter (ohne KI)

Der Filter besteht aus Wortlisten und Mustern in **`web/assets/safety.js`** – der
einzigen Quelle: Browser, Wörterbuch-Build und Tests lesen dieselbe Datei.

- **Wörter:** gesperrt sind sexuelle, vulgäre, gewalttätige und ekelerregende Wörter,
  Beleidigungen, Nazi-Begriffe sowie Politisches (Politiker, Parteien, Wahlen,
  Regierung …, auch Merkel). Stämme gelten teils nur am Wortanfang oder als ganzes
  Wort, und eine Ausnahmeliste hält harmlose Wörter frei (*Marsch*, *Methoden*,
  *Fassade*, *trotzen*, *verhängen* …). Gesperrte Wörter stecken nicht einmal im
  ausgelieferten Wörterbuch. Sie fehlen auch in Suchergebnissen, bei den Klassikern
  und in der Community-Liste; wer ein gesperrtes Wort sucht, bekommt keine Treffer.
- **Bilder:** (1) Für heikle Begriffe (Dusche, Schaumbad, Rücken, Sauna, bloße
  Körperteile …) wird gar kein Foto gesucht – es gibt den typografischen Platzhalter.
  (2) Treffer werden verworfen, wenn Kategorien des Wikipedia-Artikels oder der
  Commons-Datei, der Dateiname oder Openverse-Markierungen (`mature`, Sensitivity)
  auf Nacktheit, Sex, Gewalt, medizinische Schockbilder oder Politik hinweisen.
  Reine Herkunfts- und Lizenzkategorien („PD US Government“ …) zählen nicht.
  (3) Die 1.384 vorberechneten Bilder wurden einmal mit `node tools/audit_images.js`
  geprüft (57 aussortiert, Ergebnis in `tools/image_denylist.json`).
- **Grenzen:** Ohne KI sieht der Filter keine Pixel. Ein Foto, dessen Metadaten nichts
  verraten, kann durchrutschen, und manche harmlose Treffer fallen mit raus. Wer die
  Listen ändert, baut mit `python tools/build_dictionary.py` neu (und prüft mit
  `node --test`).

## Community-Liste (Supabase, ohne eigenen Server)

Wer ein Paar merkt, gibt ihm anonym eine Stimme. Die Liste liegt in
[Supabase](https://supabase.com/) (Postgres + PostgREST, kostenloses Konto) – deshalb
bleibt die Seite rein statisch auf GitHub Pages.

- **Datenmodell:** `community_pairs` (Wortpaar + Zeitpunkt) und `community_votes`
  (eine Zeile pro Browser-Kennung und Paar, Primärschlüssel verhindert doppelte
  Stimmen). Zwei RPC-Funktionen sind der einzige Zugang für den Browser:
  `community_list` liefert die sortierte Liste mit Zähler und „meine Stimme“,
  `community_vote` wendet gebündelte Stimmen atomar an und liefert direkt die frische
  Liste zurück (eine Anfrage pro Änderung). Gleichzeitige Stimmen können sich nicht
  mehr gegenseitig überschreiben.
- **Einrichtung:** Supabase-Projekt anlegen, `supabase/community.sql` einmal im
  SQL-Editor ausführen, dann Projekt-URL und den öffentlichen `anon`-Key in
  `COMMUNITY_SUPABASE` in `web/assets/app.js` eintragen. Der Key darf öffentlich im
  Repo stehen: Er erlaubt nur die beiden RPCs, die Tabellen sind per RLS gesperrt.
- Gespeichert werden nur das Wortpaar und eine zufällige Browser-Kennung (keine
  Namen, keine Konten). Supabase sieht beim Zugriff die IP-Adresse; jeder kann die
  Liste lesen. Das Teilen lässt sich im Tab „Community“ abschalten.
- Nichts geht beim Wechsel verloren: Die zuletzt geladene Liste und die lokale
  Warteschlange (`fm_community_v1`, `fm_community_pending_v1`) werden im alten Format
  gelesen und beim ersten erfolgreichen Abgleich automatisch übertragen.
- Alles, was vom Server kommt, wird beim Lesen geprüft (nur Buchstaben, nur Paare
  nach der Swap-Regel, keine gesperrten Wörter); die SQL-Funktionen prüfen zusätzlich
  Eingaben und Kennungen, bevor sie schreiben.
- **Hinweis:** Kostenlose Supabase-Projekte pausieren nach längerer Inaktivität und
  lassen sich im Supabase-Dashboard mit einem Klick fortsetzen. Die zuletzt geladene
  Liste bleibt in diesem Fall lokal sichtbar, wartende Stimmen bleiben in der
  Warteschlange.

## Wörterbuch

Das Wörterbuch wird aus vier freien Quellen gebaut (ca. 1,73 Mio. eindeutige
Wortformen):

- [davidak/wortliste](https://github.com/davidak/wortliste) (GPL-3.0)
- German-Words-Library (abgeleitet aus Wiktionary, CC BY-SA)
- all-the-german-words (Wiktionary + Letterpress, CC BY-SA)
- LibreOffice `de_DE_frami` / igerman98 Hunspell-Stämme (GPL)

Wortränge (`!`, `!!`, `!!!`) entstehen aus der Abdeckung in diesen Listen und aus
Worthäufigkeiten ([wordfreq](https://github.com/rspeer/wordfreq)): „Alltagswörter“
sind im Deutschen häufig *und* deutlich deutscher als englisch (daher „Wahn“, nicht
„Wan“). Vor dem Speichern wird für jedes Kompositum geprüft, dass beide getauschten
Wörter wirklich existieren – so liefert jeder gespeicherte Anker garantiert ein Paar.

Dazu kommen die Wortteile der historischen `list.txt` (113.773 Paare) als Referenz
und für die Suche. Die Rechte an dieser übernommenen Liste und an „Gemischtes
Doppel“ liegen bei den jeweiligen Rechteinhabern.

## Lokal starten

Voraussetzung: Python 3 (nur Standardbibliothek, kein PHP nötig).

**Windows:** `start-fastmerkel.cmd` doppelklicken – alternativ im Projektordner:

```powershell
python serve.py
```

Der Server öffnet automatisch `http://127.0.0.1:8787/` und liefert nur die
statischen Dateien aus. Optionen: `--port 8791`, `--no-browser`. Wörterbuch,
Generator und Bildsuche laufen komplett im Browser.

## Veröffentlichung (GitHub Pages)

`.github/workflows/pages.yml` veröffentlicht den Ordner `web/` **bei jedem Push auf
`main`** neu (oder manuell über „Run workflow“ im Actions-Tab). Der Workflow setzt
dabei automatisch eine neue Versionsnummer in die Asset-Links (kein veralteter
Browser-Cache) und legt `version.json` mit Commit und Zeitpunkt ab:
https://dennismenze.github.io/fastmerkel/version.json. Ein getrennter Job prüft die
JavaScript-Syntax und führt die Tests aus; er blockiert die Veröffentlichung nicht.

## Tests

```powershell
node --test
```

Prüft Generator (Regel, Lautgleichheit, nur echte Wörter, Anker-Pool), den
Inhaltsfilter (gesperrte und harmlose Wörter, Bild-Metadaten), die
Community-Logik (Stimmen, Warteschlange, Validierung) und die Bildsuche
(Kompositum zuerst, Weiterleitungen, Begriffsklärungen, Fehlerfälle) – alles ohne
Netzwerk.

## Projektstruktur

```
web/                      statische Website (index.html, assets/, favicon.svg)
  assets/app.js           UI, Favoriten, Suche, Community-Ansicht, Modals
  assets/generator.js     Paargenerator, Lautgleichheit (Anker- und Wilder-Modus)
  assets/safety.js        Inhaltsfilter (Wortlisten, Bild-Metadaten-Muster)
  assets/imagesearch.js   Bildsuche (Wikipedia, Commons, Openverse)
  assets/community.js     Community-Liste (Stimmen, Validierung, Warteschlange)
  assets/dictionary.js    Wörterbuch-Payload (Reimgruppen + Anker)
  assets/data.js          Klassiker + historische Paarliste
  assets/images.js        vorberechnete Bildmap
  assets/styles.css       Memorykarten-Design
serve.py                  kleiner lokaler Webserver
tests/                    Node-Tests (node --test)
tools/                    Build-Skripte (Wörterbuch, Daten, Bildmap)
list.txt                  historische Paarliste (Referenz)
.github/workflows/        GitHub-Pages-Deployment + Tests
```

Die Build-Skripte in `tools/` erzeugen `dictionary.js` (`build_dictionary.py`,
benötigt `pip install -r tools/requirements.txt` und Node.js für die Filterlisten),
`data.js` und `images.js` (`build_data.py`, lässt die Treffer aus
`image_denylist.json` weg) neu; `audit_images.js` prüft die vorberechneten Bilder. Die großen Quell-Downloads unter `tools/dicts/` und die
Build-Caches sind nicht im Repository enthalten.

## Lizenz & Rechte

Der eigene Quellcode dieses Projekts steht unter der **MIT-Lizenz** (siehe
[`LICENSE`](LICENSE)). Diese Lizenz erstreckt sich **nicht** auf übernommene
Inhalte Dritter: Wörterbuchquellen, Worthäufigkeiten, die historische Paarliste,
klassische Paare sowie Bilder und Texte von Wikipedia, Wikimedia Commons und
Openverse unterliegen den jeweiligen Lizenzen und Rechten der Urheber bzw.
Rechteinhaber. „Gemischtes Doppel“ und „Fastmerkel“ werden ohne Gewähr und ohne
Anspruch auf Rechte Dritter verwendet.
