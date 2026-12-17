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
  Wikimedia Commons, Openverse. Bildnachweise stehen auf der Kartenrückseite.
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

## Community-Liste (ohne eigene Datenbank)

Wer ein Paar merkt, gibt ihm anonym eine Stimme. Die Liste liegt als **ein kleines
JSON-Dokument** auf [api.restful-api.dev](https://restful-api.dev/) (kostenlos, ohne
Konto, CORS für alle Origins) – deshalb funktioniert sie auf GitHub Pages ohne Server.

- Gespeichert werden nur das Wortpaar und eine zufällige Browser-Kennung (keine
  Namen, keine Konten). Der Speicherdienst sieht beim Zugriff die IP-Adresse; jeder
  kann die Liste lesen. Das Teilen lässt sich im Tab „Community“ abschalten.
- Stimmen sind Mengen von Kennungen: Doppelklicks oder Wiederholungen zählen nie
  doppelt, gleichzeitige Änderungen überschreiben sich nicht (jede Änderung wird auf
  die frischeste Kopie angewendet). Nicht gesendete Stimmen bleiben lokal in einer
  Warteschlange.
- Das Dokument ist öffentlich beschreibbar. Deshalb wird alles beim Lesen geprüft:
  nur Buchstaben, nur Paare, die die Swap-Regel erfüllen, keine gesperrten Wörter.
- **Grenzen:** Der kostenlose Speicher erlaubt 50 Anfragen pro Tag und Besucher; die
  App fragt deshalb nur bei Bedarf und bündelt Änderungen. Ist das Limit erreicht,
  zeigt die App die zuletzt geladene Liste. Wer mehr Traffic erwartet, tauscht den
  Speicher aus (`COMMUNITY_OBJECT` bzw. `restfulTransport` in `web/assets/app.js`;
  jeder Dienst mit `read()`/`write()` reicht).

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
