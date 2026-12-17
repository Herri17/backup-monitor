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
- [API-Tokens](#api-tokens)
- [Konfiguration](#konfiguration)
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

1. API-Tokens in PVE und PBS anlegen ([Anleitung](#api-tokens)).
2. Ordner anlegen und Vorlagen holen:

   ```sh
   mkdir backup-monitor && cd backup-monitor
   # aus diesem Repo: compose.yaml und .env.example
   cp .env.example .env && chmod 600 .env
   ```

3. `.env` ausfüllen: Instanzen, Endpunkte, Fingerprints, Tokens und eine
   Anmeldung (mindestens lokal, siehe [Anmeldung](#anmeldung)).
4. Starten und prüfen:

   ```sh
   docker compose up -d --wait
   docker compose logs --tail=50
   ```

   Danach `http://<host>:8080` aufrufen. Für den Zugriff von außen gehört ein
   Reverse Proxy mit HTTPS davor.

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

Das Secret wird nur einmal angezeigt (`value`). Direkt in die `.env` und in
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

Nach einer Zertifikatserneuerung meldet der Monitor „Zertifikat passt nicht zum
hinterlegten Fingerprint“. Dann den neuen Wert eintragen.

## Konfiguration

Alles über Umgebungsvariablen. Vorlage mit allen Variablen und Kommentaren:
[`.env.example`](.env.example). Ist die Konfiguration ungültig, startet der
Container nicht und nennt die Variable. Secrets landen nie im Log oder im Frontend.

| Variable | Pflicht | Bedeutung |
|---|---|---|
| `PVE_INSTANCES` | ja* | IDs der PVE-Instanzen, kommagetrennt (`homelab`) |
| `PVE_<ID>_ENDPOINTS` | ja | `https://host:8006`, mehrere = Failover |
| `PVE_<ID>_FINGERPRINTS` | empfohlen | SHA-256 je Endpunkt, gleiche Reihenfolge |
| `PVE_<ID>_TOKEN_ID` / `_TOKEN_SECRET` | ja | `monitor@pve!backup-monitor` / Secret |
| `PVE_<ID>_LABEL` | nein | Anzeigename |
| `PBS_INSTANCES` | ja* | IDs der PBS-Instanzen (`main`) |
| `PBS_<ID>_ENDPOINT` | ja | `https://host:8007` |
| `PBS_<ID>_FINGERPRINT` | empfohlen | SHA-256 |
| `PBS_<ID>_TOKEN_ID` / `_TOKEN_SECRET` | ja | `monitor@pbs!backup-monitor` / Secret |
| `PBS_<ID>_LABEL` | nein | Anzeigename |
| `AUTH_*`, `OIDC_*`, `PUBLIC_URL`, `SESSION_*` | eins von beiden | eigene Anmeldung, siehe [docs/auth.md](docs/auth.md) |
| `TRUSTED_PROXIES` | | erlaubte Quell-IPs, z. B. der Reverse Proxy. Leer = alle |
| `THEME`, `THEMES_DIR` | nein | Standard-Design und Ordner für eigene, siehe [docs/themes.md](docs/themes.md) |
| `STALE_HOURS` | nein | Schwellwert „veraltet“ in Stunden (26) |
| `STALE_OVERRIDES` | nein | je VMID, z. B. `112=48,150=192`, `0` = nie veraltet |
| `TZ` / `DISPLAY_TZ` / `SCHEDULE_TZ` | nein | Zeitzone; Standard `TZ` des Containers, sonst `UTC` |
| `FOOTER_TEXT` | nein | Text in der Fußzeile (`Nur lesend.`), leer = keiner |
| `HISTORY_DAYS` | nein | Tage Historie aus den Archiven (45) |
| `SNAPSHOT_TIMEOUT` | nein | Timeout für Snapshot-Listen in Sekunden (120), langsame Datastores (NFS) brauchen länger |
| `POLL_*`, `REQUEST_TIMEOUT`, `MAX_PARALLEL`, `LOG_LEVEL` | nein | siehe `.env.example` |

\* mindestens eine Instanz. `<ID>` wird großgeschrieben, `-` wird zu `_`.

## Anmeldung

Der Monitor darf nie ohne Anmeldung erreichbar sein. Möglich sind (kombinierbar):

- **Lokale Anmeldung:** ein Benutzer mit Passwort-Hash
  (`node server/cli.ts hash-password`).
- **OIDC:** authentik, Keycloak, Authelia, Pocket ID und andere. Gruppen für
  Zugriff und Admins.
- **Reverse Proxy mit Login** (Forward Auth) und `TRUSTED_PROXIES`.

Sind lokale Anmeldung und OIDC eingerichtet, lässt sich die lokale Anmeldung in
den Einstellungen abschalten und per CLI wieder einschalten:
`docker exec backup-monitor node server/cli.ts local-login enable`.
Details: [docs/auth.md](docs/auth.md).

## Designs

Eingebaut: `neutral` (Standard) und `bogerpass`. Eigene Designs sind Ordner mit
einer `theme.css` (und optional Logos), eingehängt unter `/themes`. Auswahl als
Standard per `THEME`, pro Browser in der Kopfzeile. Anleitung mit allen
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
                                               ├─ Anmeldung (lokal / OIDC, optional)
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
  Nur mit eigener Anmeldung liegen zwei kleine Dateien in `/data`.

**Polling** (Standardwerte, per ENV änderbar):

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
| „Token abgelehnt (401)“ | Token-ID oder Secret falsch | `.env`, Token in PVE/PBS vorhanden? |
| „Keine Berechtigung für … (403)“ | ACL fehlt, oft nur beim Benutzer oder nur beim Token | `pveum user permissions …` / `proxmox-backup-manager user permissions …` |
| Historie leer, Jobs „noch nie“ | PBS-Token ohne `Audit` auf `/system/tasks` | ACL ergänzen |
| „Zertifikat passt nicht …“ | Zertifikat erneuert | Fingerprint neu auslesen |
| „… ist nicht erreichbar“ | Netz, Dienst oder Node aus | `curl -k https://<host>:8006/` vom Docker-Host |
| „Zugriff nur über den Reverse Proxy.“ | Aufruf nicht über den Proxy | `TRUSTED_PROXIES` |
| Gast „Unbekannt“ | PBS (noch) nicht erreichbar | Banner oben, `docker compose logs` |
| „… antwortet nur teilweise. Nicht aktuell: Snapshots …“ | Snapshot-Liste dauert länger als `SNAPSHOT_TIMEOUT` | `SNAPSHOT_TIMEOUT` erhöhen |
| Nach Neustart abgemeldet | kein Volume für `/data` | Volume einhängen oder `SESSION_SECRET` setzen |
| Lokale Anmeldung abgeschaltet, OIDC geht nicht | Anbieter ausgefallen | `docker exec backup-monitor node server/cli.ts local-login enable` |

Fehler je Datenquelle werden einmal geloggt, nicht bei jedem Polling-Durchlauf.
