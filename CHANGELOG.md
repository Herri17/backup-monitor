# Änderungen

## v3.3.3 (2027-01-02)

- **Zeitzone der Anzeige:** Nach dem Laden der Seite standen absolute Zeiten in
  UTC statt in der eingestellten Zeitzone (`DISPLAY_TZ`), bis man die Ansicht
  wechselte.

## v3.3.2 (2026-12-25)

- **Backups ohne PBS:** Nach einem Neustart gilt ein Gast als „Unbekannt“,
  bis die Task-Logs gelesen sind, statt für einige Minuten als „kein Backup“
  oder veraltet mit Ampel auf Fehler.

## v3.3.1 (2026-12-25)

**Sicherheit.** Bitte aktualisieren, vor allem mit eigener Anmeldung (lokal
oder OIDC).

- **Unbrauchbare Einstellungen:** Ist `settings.json` nicht lesbar oder gehen
  beim Start gespeicherte Zugriffsregeln verloren (z. B. `settings.key`
  fehlt), bleibt der Monitor gesperrt, statt in die Ersteinrichtung oder den
  Betrieb hinter einem Proxy zurückzufallen. Lokale Benutzer können sich
  weiter anmelden. Doku: `docs/troubleshooting.md#zugriff-gesperrt`.
- **Anmeldesperre:** zählt auch gleichzeitige Versuche. Die Client-IP kommt
  aus dem Teil von `X-Forwarded-For`, den der Proxy selbst angehängt hat.
  Mehrere Proxys hintereinander alle in `TRUSTED_PROXIES` eintragen.
- **Falsche API-Tokens** sperren nicht mehr die Anmeldung mit Passwort.
- **OIDC-Sitzungen** enden nach „Anmeldung gültig“ und verlängern sich nicht
  mehr bei Nutzung. Gruppen und Sperren beim Anbieter wirken so spätestens
  dann.
- **Gespeicherte Secrets** gelten nur für ihr Ziel: Wer Adresse oder
  Fingerprint einer Proxmox-Instanz, die Issuer-URL, den SMTP-Server oder den
  Server eines Webhooks mit eigenen Headern ändert, gibt das Secret erneut ein.
  Gilt auch für „Verbindung testen“ und die API. Kommt das OIDC-Client-Secret
  aus der Umgebung, lässt sich die Issuer-URL nur noch dort ändern.
- **Größe von Anfragen** an die API auf 1 MB begrenzt (Designs weiter 2 MB).
- **Ersteinrichtung:** Bei zwei gleichzeitigen Anfragen entsteht nur ein Admin.

## v3.3.0 (2026-12-20)

- **Backups ohne PBS:** Gehen alle Jobs eines Gasts per vzdump auf einen
  Storage ohne PBS (NFS, CIFS, Verzeichnis), zählt der letzte erfolgreiche
  Lauf als Backup, statt dass der Gast dauerhaft als „kein Backup“ und die
  Ampel als Fehler erscheint. Veraltet nach und Abweichungen je Gast gelten
  wie bei PBS. Typischer Fall: die VM des PBS selbst. In der API neu:
  `externalStorages` je Gast. Doku: `docs/settings.md#backups-ohne-pbs`.

- **README neu:** Beschreibung, Funktionen, Screenshots aus dem Mock-Modus,
  Schnellstart mit `MOCK=1`. Details in eigene Seiten unter `docs/`:
  `proxmox.md`, `architecture.md`, `development.md`, `troubleshooting.md`;
  Umgebungsvariablen jetzt in `docs/settings.md`.
- **Repo öffentlich:** Hinweise auf ein privates Repo und `docker login`
  entfernt, SECURITY.md mit vertraulicher Meldung über GitHub.
- **Mock-Modus:** Zeitverschiebung am letzten Lauf ausgerichtet, die
  Beispieldaten wirken damit zu jeder Tageszeit aktuell.
- **Einstellungen → API:** die Adressen der Schnittstellen nutzen die
  öffentliche Adresse, wenn eingetragen.

## v3.2.1 (2026-12-18)

- **Einstellungen am Handy:** gruppierte Liste als Startseite (wie die
  iOS-App Einstellungen), jeder Abschnitt öffnet als eigene Seite mit
  „‹ Einstellungen“. Keine seitlich wischbare Reiterleiste mehr. Am Desktop
  dieselben Gruppen in der Seitenleiste.
- **Ruhigere Oberfläche** (nach unslop von Damir Sokolovsky, CC BY 4.0):
  Kennzahlen ohne farbige Streifen, einheitliche Zahlen („9 von 13“),
  Status ohne Füllung, Orte als schlichte Tags statt Pillen, ruhigere
  Hover- und Fortschrittsanimationen.

## v3.2.0 (2026-12-17)

- **API:** alle Daten unter `/api/v1/`, abgesichert mit API-Tokens
  (Einstellungen → API). Rechte „Nur lesen“ und „Lesen und Ändern“, optional
  mit Ablauf, nur einmal angezeigt, nur als Hash gespeichert, widerrufbar. Mit
  Token auch direkt am Reverse Proxy vorbei erreichbar. Neu: `/api/v1/summary`
  (Ampel für Dashboards), `/metrics` (Prometheus), `/api/v1/openapi.json`,
  `POST /api/v1/refresh`. Doku: `docs/api.md`.
- **Benachrichtigungen:** Telegram, E-Mail und Webhooks (eigenes JSON, Discord,
  Slack, Teams, Home Assistant) für „Job fehlgeschlagen“, „Backup veraltet“,
  „Quelle nicht erreichbar“ und eine tägliche Zusammenfassung. Einmal pro
  Problem mit Entwarnung, Task-Log optional, Texte mit Platzhaltern anpassbar,
  Test-Knopf. Doku: `docs/notifications.md`.
- **Einstellungen:** jeder Abschnitt und jedes Feld verlinkt seine Doku
  (`docs/settings.md`), kürzere Hilfetexte. Einheiten stehen im Feld, Erweitert
  ist gruppiert. Auf dem Handy stehen Bearbeiten (nur Stift) und Löschen immer
  an derselben Stelle, „Automatisch“ bricht nicht mehr um, Datei-Auswahl für
  Designs als Knopf, keine verwirrenden Kennzeichen mehr bei eigenen Designs.
- **Lizenz:** MIT.

## v3.1.0 (2026-12-17)

- **Oberfläche nach den Apple HIG** (wie PrintQueue): alle Bedienelemente
  mindestens 44 × 44 px, Text 17 px (Tabellen 15 px, nichts unter 12 px), Felder
  und Dropdowns einheitlich hoch und so breit wie ihre Spalte, nichts ragt über
  den Rand, lange Werte brechen um. Auf dem Handy Tab-Leiste unten, Safe Area,
  „Bewegung reduzieren“ und „Kontrast erhöhen“ für alle Designs. Bestätigungen
  als eigener Dialog mit benannter Aktion statt Browser-Rückfrage.
  `tests/hig.test.ts` prüft die Regeln.
- **Design-Auswahl** aus der Kopfzeile in die Einstellungen („Darstellung“, für
  alle Benutzer, gilt pro Browser). Der Hell/Dunkel-Schalter bleibt oben und
  schaltet auch eigene Designs auf ihre dunkle Variante.
- **Umzug von Variablen in die Einstellungen:**
  `node server/cli.ts settings import-env [--dry-run]` übernimmt alle gesetzten
  Variablen nach `/data/settings.json` (Secrets verschlüsselt, Ausgabe nur
  Namen). Danach die Variablen entfernen.

## v3.0.0 (2026-12-17)

- **Einstellungen in der Oberfläche:** Proxmox-Instanzen (mit „Fingerprint
  abrufen“ und „Verbindung testen“), Zugriff, OIDC, Benutzer, Anzeige,
  Bewertung, Designs und Technik. Änderungen gelten ohne Neustart.
- **Umgebungsvariablen haben Vorrang** und sperren das Feld in der Oberfläche.
  Bestehende Konfigurationen per `.env` laufen unverändert weiter.
- **Secrets** aus der Oberfläche liegen AES-256-GCM-verschlüsselt in
  `/data/settings.json` (Schlüssel `/data/settings.key` oder `SETTINGS_KEY`)
  und werden nie angezeigt.
- **Benutzer** mit Rollen Admin und Leser, eigenes Passwort ändern, CLI
  `user list|add|password|remove` als Notzugang.
- **Ersteinrichtung:** Ohne Anmeldung und ohne `TRUSTED_PROXIES` legt der erste
  Besucher aus dem lokalen Netz das Admin-Konto an.
- **Designs** als ZIP hochladen und löschen.
- Start ohne Instanzen möglich; Hinweis auf der Übersicht.
- Fehlermeldungen von Endpunkten, die HTML statt JSON liefern, sind kurz und lesbar.
- **Breaking:** Ohne eigene Anmeldung und ohne `TRUSTED_PROXIES` war der Monitor
  bisher offen (mit Warnung im Log). Jetzt zeigt er die Ersteinrichtung.
  Im Proxy-Betrieb (`TRUSTED_PROXIES` gesetzt, ohne eigene Anmeldung) darf
  jeder hinter dem Proxy die Einstellungen ändern.

## v2.0.0 (2026-12-17)

Erste Version als eigenes Repository.

- **Designs:** `neutral` (neuer Standard) und `bogerpass`, eigene Designs als
  Ordner in `/themes`, Auswahl pro Browser. Siehe `docs/themes.md`.
- **Anmeldung:** optional lokaler Benutzer und/oder OIDC, lokale Anmeldung per
  UI oder CLI abschaltbar. Ohne Anmeldevariablen unverändert (Reverse Proxy).
  Siehe `docs/auth.md`.
- **Image:** `ghcr.io/herri17/backup-monitor`, amd64 und arm64.
- **Breaking:** Standard-Design ist jetzt `neutral`. Für das bisherige Aussehen
  `THEME=bogerpass` setzen.
