# Designs (Themes)

Der PBS Monitor bringt zwei Designs mit und lädt beliebig viele eigene:

| ID | Name | Beschreibung |
|---|---|---|
| `neutral` | Neutral | Standard. Kühles Grau, blauer Akzent, Systemschrift |
| `bogerpass` | BogerPass | Altrosa/Graphit, Stempelring-Logo |

Jedes Design hat eine helle und eine dunkle Variante. Hell/Dunkel folgt dem
System und lässt sich oben rechts umschalten.

## Auswahl

- **Standard für alle:** Einstellungen → Anzeige & Bewertung → „Standard-Design“
  oder Variable `THEME` (z. B. `THEME=bogerpass`, hat Vorrang). Fehlt das
  Design, nutzt der Monitor `neutral` und schreibt eine Warnung ins Log.
- **Pro Browser:** Einstellungen → Darstellung (für alle Benutzer). Die Wahl gilt
  nur für diesen Browser (localStorage) und überschreibt den Standard.
  „(Standard)“ markiert das Standard-Design.
- **Hell/Dunkel:** Symbol oben neben dem Zahnrad oder Einstellungen →
  Darstellung. Gilt für jedes Design, auch eigene: Die App wechselt dann zwischen
  dem hellen und dem dunklen Block der `theme.css` (siehe unten). Fehlt der
  dunkle Block, gelten im Dunkelmodus die Farben des Basis-Designs (`extends`).

## Eigenes Design erstellen

Ein Design ist ein Ordner mit mindestens einer Datei `theme.css`. Zwei Wege,
ihn einzubinden (Schritt 4):

- **Hochladen** in den Einstellungen als ZIP (landet in `/data/themes`, dort
  auch wieder löschbar), oder
- **Einhängen** als Ordner im Themes-Verzeichnis (`THEMES_DIR`, im Container
  `/themes`), z. B. wenn die Designs in Git liegen.

### 1. Ordner anlegen

Der Ordnername ist die ID: nur `a-z`, `0-9` und `-`, höchstens 40 Zeichen.
`neutral` und `bogerpass` sind reserviert.

```
themes/
└── ozean/
    ├── theme.json        # optional: Name, Basis-Design, Browserfarbe
    ├── theme.css         # Pflicht: Farben und Schriften
    ├── logo-light.svg    # optional: Logo für helle Darstellung (34 × 34 px angezeigt)
    ├── logo-dark.svg     # optional: Logo für dunkle Darstellung
    ├── favicon.svg       # optional: nur wirksam, wenn das Design Standard ist (THEME)
    ├── favicon-32.png    # optional
    ├── favicon.ico       # optional
    └── apple-touch-icon.png  # optional, 180 × 180 px
```

Ein fertiges Beispiel liegt in [`examples/themes/ozean/`](../examples/themes/ozean/).

### 2. `theme.json` (empfohlen)

```json
{
  "label": "Ozean",
  "extends": "neutral",
  "themeColor": { "light": "#f3f8f9", "dark": "#0c1517" }
}
```

| Feld | Bedeutung |
|---|---|
| `label` | Name in der Auswahl (höchstens 40 Zeichen). Ohne Angabe: die ID |
| `extends` | `neutral` oder `bogerpass`. Das eigene CSS wird **nach** dem Basis-Design geladen, du änderst also nur, was anders sein soll. Fehlende Logos und Favicons kommen ebenfalls vom Basis-Design |
| `themeColor` | Farbe der Browser-Leiste (mobil, PWA) je Darstellung, `#rrggbb` |

Ohne `extends` muss `theme.css` **alle** Variablen setzen (Liste unten).
Fehlende Logos kommen dann vom Design `neutral`.

### 3. `theme.css`

Zwei Blöcke: hell (`:root`) und dunkel (`:root[data-scheme='dark']`). Die App
setzt `data-scheme` immer, auch wenn „Wie das System“ gewählt ist. Eine
`@media (prefers-color-scheme)`-Abfrage ist deshalb nicht nötig.

```css
:root {
  --bg: #f3f8f9;
  --accent-strong: #0b6e7a;
}

:root[data-scheme='dark'] {
  --bg: #0c1517;
  --accent-strong: #6fd0db;
  --on-accent: #0c1517;
}
```

### Variablen

| Variable | Wofür | Hinweis |
|---|---|---|
| `--bg` | Seitenhintergrund | |
| `--surface` | Karten, Kopfzeile, Tabellen | |
| `--surface-2` | Chips, Zähler, Hover-Flächen | |
| `--text` | Fließtext | Kontrast ≥ 4,5:1 zu `--bg` und `--surface` |
| `--text-muted` | Nebentexte, Tabellenköpfe | Kontrast ≥ 4,5:1 zu `--surface` |
| `--accent` | dekorativer Akzent (Hover-Rahmen) | nie für Text |
| `--accent-strong` | Links, Fokusrahmen, Logo-Wort, aktive Navigation | Kontrast ≥ 4,5:1 zu `--surface` |
| `--on-accent` | Text auf `--accent-strong` | |
| `--border` | Rahmen und Trennlinien | |
| `--ok` / `--warn` / `--err` / `--run` / `--unknown` | Statusfarben (erfolgreich, Warnung, Fehler, läuft, unbekannt) | Kontrast ≥ 4,5:1, der Status steht immer zusätzlich als Icon und Text da |
| `--tint` | Deckkraft der Status-Hintergründe, z. B. `11%` | dunkel etwas höher |
| `--backdrop` | Abdunklung hinter Dialogen, z. B. `rgb(0 0 0 / 50%)` | |
| `--radius` / `--radius-sm` | Eckenradius Karten / Bedienelemente | |
| `--shadow` | Schatten der Karten | dunkel meist `none` |
| `--font` | Schrift der Oberfläche | |
| `--font-brand` | Schrift des Produktnamens | |
| `--font-mono` | Logs, IDs | |

Im Zweifel die eingebauten Designs als Vorlage nehmen:
[`web/public/themes/neutral/theme.css`](../web/public/themes/neutral/theme.css).

### 4. Einbinden

**Hochladen:** Ordner als ZIP packen (z. B. `zip -r ozean.zip ozean`), dann
Einstellungen → Designs → „Eigenes Design hochladen“. Der Name wird zur ID.
Erlaubt sind nur die Dateien aus der Liste oben, direkt im ZIP oder in genau
einem Ordner darin; andere Dateien lehnt der Monitor mit Begründung ab
(macOS-Reste wie `__MACOSX/` und `.DS_Store` werden ignoriert). Ein erneuter
Upload mit gleichem Namen ersetzt das Design. Höchstens 2 MB je ZIP.

**Einhängen** per Docker Compose, Ordner nur lesend:

```yaml
services:
  backup-monitor:
    volumes:
      - ./themes:/themes:ro
    environment:
      - THEME=ozean   # optional: als Standard für alle
```

Neue oder geänderte Designs erscheinen nach spätestens 10 Sekunden, ohne
Neustart. Den Browser danach neu laden. Gibt es denselben Namen in `/themes` und
als Upload, gilt der Ordner in `/themes`.

Lokal ohne Container: `THEMES_DIR=./themes npm run dev`.

## Grenzen und Sicherheit

- Ausgeliefert werden nur die Dateien aus der Liste oben, jede höchstens 512 KB.
  Andere Dateien, Unterordner und Symlinks, die aus dem Themes-Verzeichnis
  herausführen, ignoriert der Monitor.
- Die Content-Security-Policy erlaubt nur Inhalte vom Monitor selbst. Webfonts,
  Bilder oder `@import` von fremden Servern lädt der Browser deshalb nicht.
  Bilder im CSS gehen als `data:`-URL. Schriften nur als Namen installierter
  Schriften angeben, mit Systemschrift als Rückfall.
- Ein Design ändert nur das Aussehen. Texte, Aufbau und Funktionen bleiben gleich.

## Prüfen

1. Design in der Auswahl wählen, hell und dunkel ansehen.
2. Übersicht mit laufendem Task, Fehlern und Warnungen ansehen (zum Testen
   `MOCK=1` und `MOCK_DOWN=pbs`, siehe [development.md](development.md#mock-daten)).
3. Fokus mit der Tab-Taste: Der Fokusrahmen (`--accent-strong`) muss überall
   sichtbar sein.
4. Kontraste z. B. mit den Entwicklertools des Browsers prüfen
   (Accessibility → Contrast).
