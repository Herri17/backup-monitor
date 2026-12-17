# PBS Monitor

Read-only-Übersicht über alle Backup-Tasks: vzdump-Jobs in Proxmox VE sowie
Garbage Collection, Prune, Verify und Sync im Proxmox Backup Server. Dazu je
Gast (VM/CT) alle Snapshots aus allen Datastores mit Ort, Größe,
Verify-Status, Schutz, Notizen und Kopien.

Der Monitor **liest nur**. Er stellt nur GET-Anfragen an PVE und PBS, die
Tokens haben Audit-Rollen, und er startet, stoppt oder ändert nichts.

## Inhalt

- [Schnellstart](#schnellstart)
- [Funktionen](#funktionen)
- [API-Tokens](#api-tokens) (für Proxmox)
- [Einstellungen](#einstellungen) · ausführlich: [docs/settings.md](docs/settings.md)
- [Benachrichtigungen](#benachrichtigungen) · ausführlich: [docs/notifications.md](docs/notifications.md)
- [API und Dashboards](#api-und-dashboards) · ausführlich: [docs/api.md](docs/api.md)
- [Anmeldung](#anmeldung) · ausführlich: [docs/auth.md](docs/auth.md)
- [Designs](#designs) · ausführlich: [docs/themes.md](docs/themes.md)
- [Update und Rollback](#update-und-rollback)
- [Architektur](#architektur)
- [Entwicklung](#entwicklung)
- [Fehlersuche](#fehlersuche)
- [Sicherheit](SECURITY.md)

## Schnellstart

Voraussetzung: Docker mit Compose, Zugriff auf `ghcr.io/herri17/backup-monitor`
(das Repo ist privat: einmal `docker login ghcr.io` mit einem GitHub-Token mit
Recht `read:packages`).

1. Ordner anlegen, [`compose.yaml`](compose.yaml) aus diesem Repo hineinlegen,
   starten:

   ```sh
   mkdir backup-monitor && cd backup-monitor
   # compose.yaml aus diesem Repo hierher kopieren
   docker compose up -d --wait
   ```

2. `http://<host>:8080` aus dem lokalen Netz öffnen und das erste Admin-Konto
   anlegen ([Ersteinrichtung](docs/auth.md#ersteinrichtung)).
3. API-Tokens in PVE und PBS anlegen ([Anleitung](#api-tokens)) und unter
   **Einstellungen → Proxmox** eintragen. „Fingerprint abrufen“ und
   „Verbindung testen“ helfen dabei. Die Daten erscheinen ohne Neustart.
4. Für den Zugriff von außen einen Reverse Proxy mit HTTPS davorsetzen und
   unter **Einstellungen → Zugriff & Anmeldung** die öffentliche Adresse und
   optional OIDC eintragen.

Wer lieber alles per Datei konfiguriert: [`.env.example`](.env.example) als
`.env` neben `compose.yaml` legen. Variablen haben Vorrang vor der Oberfläche.

Ohne Live-Zugriff ausprobieren: `MOCK=1` zeigt anonymisierte Beispieldaten.

## Funktionen

**Übersicht**
- Zusammenfassung: laufende Tasks, Job-Ergebnisse, Gäste mit aktuellem Backup, verwaiste Gruppen.
- Laufende Tasks mit Fortschritt (vzdump: Gast x von y, GC: Phase, Verify/Sync: Prozent).
- Je Job: Status, letzter Lauf mit Dauer, Ergebnis und Log, nächster Lauf, fehlgeschlagene Gäste, Aufbewahrung, Auswahl, Ziel.
- PVE-Cluster-Jobs laufen auf jedem Node als eigener Task, ein Lauf fasst sie zusammen.
- Datastore-Belegung.

**Historie**: alle Läufe aus den Task-Archiven, filterbar nach Zeitraum, Art,
Status, Job und Freitext (VMID, Fehlertext, Datastore). Die Filter stehen in der URL.

**Gäste**: alle VMs und CTs mit Node, letztem Backup, Anzahl Snapshots, Orten
(PBS → Datastore → Namespace) und Jobs.

| Zustand | Bedeutung |
|---|---|
| Gesichert | Letzter Snapshot jünger als der Schwellwert (Standard 26 h) |
| Veraltet | In einem Job, aber der letzte Snapshot ist älter |
| Kein Backup | In einem Job, aber ohne Snapshot |
| Nicht eingeplant | In keinem aktiven Job |
| Unbekannt | Ein PBS hat noch keine Snapshot-Liste geliefert (kein Fehlalarm) |

Ein Klick zeigt die Snapshots aller Orte mit Verify-Status, Schutz,
Verschlüsselung, Kopien (gleicher Snapshot an anderem Ort und zuständiger
Sync-Job) und Notiz.

**Verwaist**: Backup-Gruppen, deren VMID es in PVE nicht mehr gibt.

**Fehlertoleranz**: Ist eine Instanz nicht erreichbar, bleiben ihre letzten
Daten sichtbar und ein Banner nennt Instanz, Fehler und Stand. Fällt ein
PVE-Node aus, fragt der Monitor den nächsten.

**Benachrichtigungen**: Telegram, E-Mail und Webhooks (eigenes JSON, Discord,
Slack, Teams, Home Assistant) bei fehlgeschlagenen Jobs, veralteten Backups und
nicht erreichbaren Quellen, mit Entwarnung und täglicher Zusammenfassung.

**API**: REST unter `/api/v1/` mit API-Tokens, Ampel-Endpunkt für Dashboards,
Prometheus-Metriken unter `/metrics`, OpenAPI-Beschreibung.

**Darstellung**: Designs `neutral` und `bogerpass` plus eigene, hell und
dunkel. Status immer mit Icon und Text. Responsiv bis Smartphone. Oberfläche
auf Deutsch.

## API-Tokens

Je ein Benutzer mit Token auf PVE und PBS, beide nur mit Audit-Rechten. Bei
Tokens mit Privilege Separation gilt die Schnittmenge aus den Rechten von
Benutzer und Token, deshalb bekommen **beide** die ACL.

### Proxmox VE (Rolle `PVEAuditor`)

Auf einem Node des Clusters:

```sh
pveum user add monitor@pve --comment "PBS Monitor (nur lesend)"
pveum acl modify / --users monitor@pve --roles PVEAuditor
pveum user token add monitor@pve backup-monitor --privsep 1 --comment "PBS Monitor"
pveum acl modify / --tokens 'monitor@pve!backup-monitor' --roles PVEAuditor
```

Das Secret wird nur einmal angezeigt (`value`). Direkt in die Einstellungen (bzw. `.env`) und in
den eigenen Passwortmanager übernehmen.

`PVEAuditor` auf `/` enthält `Sys.Audit`, `VM.Audit`, `Datastore.Audit`,
`Pool.Audit` und `SDN.Audit`: Backup-Jobs, Storages, Gäste, Tasks und
Task-Logs anderer Benutzer sind lesbar, Schreibrechte gibt es keine. Der
Benutzer braucht kein Passwort.

```sh
pveum user permissions 'monitor@pve!backup-monitor' --path /
```

### Proxmox Backup Server (Rollen `DatastoreAudit` und `Audit`)

```sh
proxmox-backup-manager user create monitor@pbs --comment "PBS Monitor (nur lesend)"
proxmox-backup-manager user generate-token monitor@pbs backup-monitor

for id in monitor@pbs 'monitor@pbs!backup-monitor'; do
  proxmox-backup-manager acl update /datastore    DatastoreAudit --auth-id "$id"
  proxmox-backup-manager acl update /system/tasks Audit          --auth-id "$id"
  proxmox-backup-manager acl update /remote       Audit          --auth-id "$id"
done
```

| Pfad | Rolle | Wofür |
|---|---|---|
| `/datastore` | `DatastoreAudit` | Datastores, Namespaces, Snapshots, Notizen, Belegung, GC-, Prune-, Verify- und Sync-Status |
| `/system/tasks` | `Audit` | Tasks und Logs anderer Benutzer (GC/Prune/Verify/Sync laufen als `root@pam`) |
| `/remote` | `Audit` | Remotes (Name/Host) für Sync-Jobs, ohne Passwörter |

Ohne `/system/tasks` sieht der Token nur seine eigenen Tasks, Historie und
Fortschritt bleiben dann leer.

```sh
proxmox-backup-manager user permissions 'monitor@pbs!backup-monitor' --path /datastore/<datastore>
```

### Zertifikats-Fingerprints

PVE und PBS nutzen meist selbst signierte Zertifikate. Der Monitor pinnt den
SHA-256-Fingerprint je Endpunkt (wie PVE bei PBS-Storages). Ein `insecure`
gibt es nicht. Ohne Fingerprint prüft er gegen die System-CAs.

```sh
# PVE, je Node (bei eigenem Zertifikat pveproxy-ssl.pem statt pve-ssl.pem)
openssl x509 -in /etc/pve/local/pve-ssl.pem -noout -fingerprint -sha256
# PBS
proxmox-backup-manager cert info | grep -i fingerprint
```

In den Einstellungen liest „Fingerprint abrufen“ den Wert direkt vom Server. Ihn
danach mit der Ausgabe oben bzw. der Proxmox-Oberfläche vergleichen.

Nach einer Zertifikatserneuerung meldet der Monitor „Zertifikat passt nicht zum
hinterlegten Fingerprint“. Dann den neuen Wert eintragen.

## Einstellungen

Alles, was der Monitor kennt, lässt sich als Admin in der Oberfläche einstellen
(Zahnrad oben rechts):

| Bereich | Inhalt |
|---|---|
| Proxmox | PVE- und PBS-Instanzen: Endpunkte, Fingerprints, Tokens, Verbindungstest |
| Zugriff & Anmeldung | erlaubte Quell-IPs (Reverse Proxy), öffentliche Adresse, Sitzungsdauer, OIDC, lokale Anmeldung an/aus |
| Benutzer | lokale Benutzer mit Rolle Admin oder Leser |
| Benachrichtigungen | Kanäle (Telegram, E-Mail, Webhook), Regeln, Texte |
| API | API-Tokens für Dashboards, Skripte und Prometheus |
| Anzeige & Bewertung | Standard-Design, Zeitzonen, Fußzeile, „veraltet nach“, Ausnahmen je Gast, Historie |
| Darstellung | Design und Hell/Dunkel für diesen Browser (auch für Leser) |
| Eigene Designs | eigene Designs als ZIP hochladen und löschen |
| Erweitert | Abfrage-Intervalle, Timeouts, parallele Anfragen, Log-Level |
| Mein Konto | eigenes Passwort ändern (auch für Leser) |

Gespeichert wird in `/data/settings.json` (Volume nötig, siehe `compose.yaml`).
Änderungen gelten sofort, ohne Neustart. Ungültige Werte lehnt der Monitor beim
Speichern mit Begründung ab.

**Secrets** (Token-Secrets, OIDC-Client-Secret, Bot-Token, SMTP-Passwort, Webhook-URLs) liegen dort mit AES-256-GCM
verschlüsselt. Der Schlüssel ist `/data/settings.key` (wird erzeugt) oder
`SETTINGS_KEY` (mindestens 32 Zeichen), dann liegt er nicht neben den Daten.
Die Oberfläche zeigt Secrets nie an, nur „gesetzt“, und erlaubt Ersetzen oder
Entfernen.

### Umgebungsvariablen

Jede Einstellung hat eine gleichnamige Umgebungsvariable. **Die Variable hat
Vorrang:** Das Feld erscheint dann in der Oberfläche gesperrt („Umgebung“).
Leere Variablen zählen als nicht gesetzt. So lässt sich der Monitor auch ganz
ohne Oberfläche betreiben, z. B. per GitOps. Vorlage mit allen Variablen:
[`.env.example`](.env.example).

| Variable | Bedeutung |
|---|---|
| `PVE_INSTANCES` | IDs der PVE-Instanzen, kommagetrennt (`homelab`). Gesetzt = Liste nur per Variable |
| `PVE_<ID>_ENDPOINTS` | `https://host:8006`, mehrere = Failover |
| `PVE_<ID>_FINGERPRINTS` | SHA-256 je Endpunkt, gleiche Reihenfolge (empfohlen) |
| `PVE_<ID>_TOKEN_ID` / `_TOKEN_SECRET` | `monitor@pve!backup-monitor` / Secret |
| `PVE_<ID>_LABEL` | Anzeigename |
| `PBS_INSTANCES`, `PBS_<ID>_ENDPOINT`, `_FINGERPRINT`, `_TOKEN_ID`, `_TOKEN_SECRET`, `_LABEL` | dasselbe für PBS (`https://host:8007`) |
| `TRUSTED_PROXIES`, `PUBLIC_URL`, `SESSION_DAYS`, `COOKIE_SECURE`, `OIDC_*` | Zugriff und Anmeldung, siehe [docs/auth.md](docs/auth.md) |
| `AUTH_LOCAL_USER` / `AUTH_LOCAL_PASSWORD_HASH` | fester Admin per Variable (Alternative zu Benutzern in der Oberfläche) |
| `THEME` | Standard-Design, siehe [docs/themes.md](docs/themes.md) |
| `DISPLAY_TZ` / `SCHEDULE_TZ` | Zeitzone der Anzeige / der Proxmox-Hosts; Standard `TZ` des Containers, sonst `UTC` |
| `FOOTER_TEXT` | Text in der Fußzeile (`Nur lesend.`) |
| `STALE_HOURS`, `STALE_OVERRIDES`, `HISTORY_DAYS` | Bewertung: veraltet nach (26 h), Ausnahmen `112=48,150=192` (`0` = nie), Historie (45 Tage) |
| `POLL_*`, `REQUEST_TIMEOUT`, `SNAPSHOT_TIMEOUT`, `MAX_PARALLEL`, `LOG_LEVEL` | Technik, siehe `.env.example` |

Nur als Variable, weil sie vor dem Start feststehen müssen:

| Variable | Bedeutung |
|---|---|
| `PORT` | Port im Container (8080) |
| `DATA_DIR` | beschreibbarer Ordner für Einstellungen und Schlüssel (`/data`) |
| `THEMES_DIR` | Ordner mit fest eingehängten Designs (`/themes`) |
| `SETTINGS_KEY` | Schlüssel für die Secrets in `settings.json` (statt `/data/settings.key`) |
| `SESSION_SECRET` | Schlüssel für Sitzungen (statt `/data/session.key`) |
| `MOCK` | `1` = Beispieldaten ohne Live-Zugriff |

**Von Variablen auf die Oberfläche umziehen:** Volume für `/data` einhängen,
dann im laufenden Container

```sh
docker exec backup-monitor node server/cli.ts settings import-env --dry-run   # nur anzeigen
docker exec backup-monitor node server/cli.ts settings import-env
```

Der Befehl übernimmt alle gesetzten Variablen (Secrets verschlüsselt) und gibt
nur ihre Namen aus. Danach die Variablen aus `.env`/Compose entfernen und den
Container neu erstellen (`docker compose up -d`), sonst bleiben die Felder
gesperrt.

`<ID>` wird großgeschrieben, `-` wird zu `_`. Sind die gespeicherten
Einstellungen beim Start ungültig (z. B. nach einer Änderung an den Variablen),
startet der Monitor nur mit den Variablen und zeigt den Fehler in den
Einstellungen an.

## Benachrichtigungen

Einstellungen → Benachrichtigungen. Je Kanal wählbar, welche Ereignisse er
bekommt und ob das Task-Log angehängt wird. Jedes Problem wird einmal gemeldet,
dazu eine Entwarnung, sobald es behoben ist. Texte mit Platzhaltern lassen sich
anpassen. Anleitung für Telegram, E-Mail, Webhooks und Home Assistant:
[docs/notifications.md](docs/notifications.md).

## API und Dashboards

Einstellungen → API → Token anlegen (nur lesen oder lesen und ändern), dann:

```bash
curl -H "Authorization: Bearer bmt_…" https://monitor.example.com/api/v1/summary
```

- `/api/v1/summary`: Ampel mit Zählern und Problemen, z. B. für Homepage oder
  einen REST-Sensor in Home Assistant
- `/metrics`: Prometheus/Grafana
- `/api/v1/openapi.json`: alle Endpunkte

Mit Token geht der Zugriff auch direkt am Reverse Proxy vorbei. Alles Weitere:
[docs/api.md](docs/api.md).

## Anmeldung

Der Monitor ist nie ohne Anmeldung erreichbar. Möglich sind (kombinierbar):

- **Lokale Benutzer** mit Rolle Admin oder Leser, verwaltet in der Oberfläche.
- **OIDC:** authentik, Keycloak, Authelia, Pocket ID und andere, mit Gruppen
  für Zugriff und Admins.
- **Reverse Proxy mit Login** (Forward Auth) und erlaubten Quell-IPs.

Beim ersten Start legt man das erste Admin-Konto im Browser an (nur aus dem
lokalen Netz). Notzugang per CLI im Container, z. B.
`docker exec -it backup-monitor node server/cli.ts user password admin`.
Details: [docs/auth.md](docs/auth.md).

## Designs

Eingebaut: `neutral` (Standard) und `bogerpass`. Eigene Designs sind Ordner mit
einer `theme.css` (und optional Logos): als ZIP in den Einstellungen hochladen
oder als Ordner unter `/themes` einhängen. Standard in den Einstellungen bzw.
per `THEME`, pro Browser unter Einstellungen → Darstellung. Hell/Dunkel über das Symbol oben, auch für eigene Designs. Anleitung mit allen
Variablen und Beispiel: [docs/themes.md](docs/themes.md).

## Update und Rollback

- **Images:** `ghcr.io/herri17/backup-monitor:vX.Y.Z` für jede Version, `latest`
  für die neueste. Im Betrieb eine feste Version eintragen. In GHCR bleiben
  nur die letzten zwei Versionen.
- **Update:** Version in `compose.yaml` erhöhen, `docker compose pull && docker compose up -d --wait`.
- **Rollback:** vorherige Version eintragen, gleiche Befehle.
- **Proxmox-Updates:** getestet mit PVE 9.2 und PBS 4.2. Nach Major-Updates
  kurz prüfen, ob alle Jobs, Läufe und Snapshots erscheinen.

## Architektur

```
Browser ──HTTPS──▶ Reverse Proxy ──HTTP :8080──▶ PBS Monitor (Docker)
                                               ├─ Anmeldung (lokal / OIDC / Proxy)
                                               ├─ Einstellungen (/data/settings.json)
                                               ├─ Hono-API (/api/*)
                                               ├─ Collector (Polling, Cache im Speicher)
                                               └─ Frontend (Svelte, statisch)
                                                      │ HTTPS, Fingerprint-Pinning, API-Token (Audit)
                                       ┌──────────────┼──────────────┐
                                       ▼              ▼              ▼
                                 PVE-Node 1     PVE-Node 2      PBS :8007
                                   :8006       (Failover)
```

- TypeScript durchgängig, gemeinsame Typen in `shared/types.ts`.
- Backend: Node 26 führt die `.ts`-Dateien direkt aus (Type Stripping), ohne Build-Schritt.
- Laufzeit-Abhängigkeiten: `hono`, `@hono/node-server`, `undici` (TLS-Pinning),
  `zod` (Konfiguration), `openid-client` (OIDC).
- Frontend: Svelte 5 + Vite, eigenes CSS mit Theme-Variablen, keine UI-Bibliothek, kein CDN.
- Keine Datenbank: Historie aus den Task-Archiven von PVE/PBS, alles im Speicher.
  In `/data` liegen nur Einstellungen, Benutzer, hochgeladene Designs und die
  Schlüssel (`settings.key`, `session.key`).
- Einstellungen: Werte aus der Oberfläche, darüber die Umgebungsvariablen
  (`server/config.ts`). Beim Speichern baut `server/runtime.ts` App und
  Collector neu auf; Instanzen mit unveränderter Verbindung behalten ihre Daten.

**Polling** (Standardwerte, in den Einstellungen unter „Erweitert“ änderbar):

| Stufe | Intervall | Inhalt |
|---|---|---|
| fast | 10 s | Status und Log-Tail laufender Tasks, nur solange etwas läuft |
| tasks | 60 s | Task-Listen (inkrementell, alle 30 min vollständig), PBS-Job-Status, PVE-Nodes |
| config | 5 min | Gäste, Backup-Jobs, Storages, Datastores, Namespaces, Belegung, Remotes |
| snapshots | 10 min | Snapshot-Listen, zusätzlich 20 s nach dem Ende von Backup, Sync, Prune oder Verify |

Das Frontend liest nur den Cache des Backends und fragt nie direkt PVE oder PBS.
Logs und Notizen werden erst beim Öffnen geladen, und nur für Tasks und
Snapshots, die der Collector kennt.

**Zuordnung:** PVE-Gast ↔ PBS-Gruppe über Typ und VMID. Ein PVE-Storage gehört
zur PBS-Instanz mit gleichem Fingerprint oder Host. Ein vzdump-Task gehört zu
dem Job, dessen Storage und Auswahl in der ersten Logzeile stehen, ersatzweise
über den Zeitplan.

**Nächster Lauf:** PVE und PBS liefern `next-run`. Fehlt der Wert, rechnet
`server/schedule/calendar.ts` ihn aus dem Kalender-Event in `SCHEDULE_TZ`,
inklusive Sommerzeit.

## Entwicklung

```sh
npm ci
git config core.hooksPath scripts/hooks   # Pre-Commit-Hook (gitleaks, noreply-Adresse)
npm run dev          # Backend mit Mock-Daten auf :8080
npm run dev:web      # Frontend mit Hot Reload auf :5173 (Proxy auf :8080)
npm run check        # tsc + svelte-check
npm test             # Vitest
npm run build        # Frontend nach dist/web
```

**Mock-Daten** (`MOCK=1`): `mock/fixtures/` enthält anonymisierte
API-Antworten, die in ganzen Tagen auf „heute“ verschoben werden: ein laufender
Sync, ein fehlgeschlagener Gast, ein Verify mit Warnung, ein veralteter Gast,
eine verwaiste VM, ein geschützter Snapshot mit Notiz. `MOCK_DOWN=pbs`, `pve`
oder `pve1` simuliert Ausfälle.

Eigene Mock-Daten: Rohdaten lesend erfassen und `node scripts/make-fixtures.ts <dir>`
ausführen. **Vor dem Commit anonymisieren** (Gastnamen, IPs, Benutzer,
Kommentare), siehe [SECURITY.md](SECURITY.md).

**Icons:** `python3 scripts/make-icons.py web/public/themes` erzeugt die SVGs der
eingebauten Designs.

## Fehlersuche

| Anzeige | Ursache | Prüfen |
|---|---|---|
| „Token abgelehnt (401)“ | Token-ID oder Secret falsch | Einstellungen → Proxmox → „Verbindung testen“, Token in PVE/PBS vorhanden? |
| „Keine Berechtigung für … (403)“ | ACL fehlt, oft nur beim Benutzer oder nur beim Token | `pveum user permissions …` / `proxmox-backup-manager user permissions …` |
| Historie leer, Jobs „noch nie“ | PBS-Token ohne `Audit` auf `/system/tasks` | ACL ergänzen |
| „Zertifikat passt nicht …“ | Zertifikat erneuert | Fingerprint neu auslesen |
| „… ist nicht erreichbar“ | Netz, Dienst oder Node aus | `curl -k https://<host>:8006/` vom Docker-Host |
| „Zugriff nur über den Reverse Proxy.“ | Aufruf nicht über den Proxy | erlaubte Quell-IPs (`TRUSTED_PROXIES`) |
| „HTML-Seite statt Proxmox-API“ | falscher Port oder kein Proxmox | PVE `:8006`, PBS `:8007` |
| Einstellungen lassen sich nicht speichern, Log „/data ist nicht beschreibbar“ | Container `read_only` ohne Volume für `/data` | Volume für `/data` einhängen (siehe `compose.yaml`) |
| „Ersteinrichtung ist nur aus dem lokalen Netz möglich“ | Aufruf über öffentliche IP/Proxy | aus dem LAN öffnen oder `docker exec -it backup-monitor node server/cli.ts user add admin` |
| Passwort vergessen | | `docker exec -it backup-monitor node server/cli.ts user password <name>` |
| Secrets „nicht entschlüsselbar“ im Log | `settings.key` bzw. `SETTINGS_KEY` geändert | Secrets in den Einstellungen neu eintragen |
| Gast „Unbekannt“ | PBS (noch) nicht erreichbar | Banner oben, `docker compose logs` |
| „… antwortet nur teilweise. Nicht aktuell: Snapshots …“ | Snapshot-Liste dauert länger als `SNAPSHOT_TIMEOUT` | `SNAPSHOT_TIMEOUT` erhöhen |
| Nach Neustart abgemeldet | kein Volume für `/data` | Volume einhängen oder `SESSION_SECRET` setzen |
| Lokale Anmeldung abgeschaltet, OIDC geht nicht | Anbieter ausgefallen | `docker exec backup-monitor node server/cli.ts local-login enable` |

Fehler je Datenquelle werden einmal geloggt, nicht bei jedem Polling-Durchlauf.

## Lizenz

MIT, siehe [LICENSE](LICENSE).
