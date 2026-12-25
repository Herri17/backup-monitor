# Einstellungen

Alles lässt sich in der Oberfläche einstellen (Zahnrad oben rechts, nur für Admins). Gespeichert wird in `DATA_DIR/settings.json` im Volume. Secrets wie Token-Secrets, Passwörter und Webhook-URLs liegen dort verschlüsselt (AES-256-GCM, Schlüssel in `settings.key`).

Jedes Feld hat eine gleichnamige Umgebungsvariable (in Klammern). Ist sie gesetzt, gewinnt sie, und das Feld ist in der Oberfläche gesperrt („Umgebung“). Für den Umzug von Variablen in die Oberfläche gibt es `node server/cli.ts settings import-env`, siehe [unten](#von-variablen-in-die-oberfläche-umziehen).

| Bereich | Inhalt | Doku |
|---|---|---|
| Proxmox | PVE- und PBS-Instanzen | [unten](#proxmox) |
| Zugriff & Anmeldung | Quell-IPs, OIDC, lokale Anmeldung | [unten](#zugriff), [auth.md](auth.md) |
| Benutzer | Lokale Benutzer und Rollen | [auth.md](auth.md#lokale-benutzer) |
| Benachrichtigungen | Telegram, E-Mail, Webhooks | [notifications.md](notifications.md) |
| API | Tokens für Dashboards und Skripte | [api.md](api.md) |
| Anzeige & Bewertung | Standard-Design, Zeitzonen, Schwellwerte | [unten](#anzeige) |
| Darstellung | Design und Hell/Dunkel pro Browser | [themes.md](themes.md#auswahl) |
| Eigene Designs | ZIP hochladen | [themes.md](themes.md) |
| Erweitert | Abfrageintervalle, Zeitlimits | [unten](#erweitert) |

## Proxmox

Je Instanz: eine ID (intern, a-z 0-9 - _), ein Anzeigename, Endpunkte, Token-ID und Token-Secret.

- **Proxmox VE:** alle Nodes eines Clusters als Endpunkte eintragen. Fällt einer aus, fragt der Monitor den nächsten.
- **Proxmox Backup Server:** genau ein Endpunkt.
- **Fingerprint:** SHA-256 des Zertifikats. Mit „Abrufen“ holt der Monitor ihn vom Server, bitte mit dem Wert im Proxmox-Dashboard vergleichen. Leer = Prüfung gegen die System-CAs (für Zertifikate von Let's Encrypt o. ä.).
- **Tokens:** nur Leserechte. Anleitung: [proxmox.md](proxmox.md).
- „Verbindung testen“ ruft `/version` auf jedem Endpunkt ab.
- Ändern sich Adresse oder Fingerprint, das Token-Secret erneut eingeben. So lässt sich ein gespeichertes Secret nicht an einen anderen Server schicken. Dasselbe gilt für das OIDC-Client-Secret bei einer neuen Issuer-URL. Kommt das Client-Secret aus der Umgebung, auch `OIDC_ISSUER` dort setzen.

Variablen: `PVE_INSTANCES`, `PVE_<ID>_LABEL`, `PVE_<ID>_ENDPOINTS`, `PVE_<ID>_FINGERPRINTS`, `PVE_<ID>_TOKEN_ID`, `PVE_<ID>_TOKEN_SECRET`, für PBS entsprechend mit `PBS_` und `ENDPOINT`/`FINGERPRINT` in der Einzahl.

## Zugriff

### Erlaubte Quell-IPs

(`TRUSTED_PROXIES`) Nur diese IPs dürfen den Monitor aufrufen, meist der Reverse Proxy. Loopback ist immer erlaubt, API-Clients mit gültigem [Token](api.md#tokens) ebenfalls. Leer = alle.

Ohne eigene Anmeldung gilt jeder, der über diese IPs kommt, als Admin (Betriebsart „Reverse Proxy“). Deshalb nie leeren, solange keine eigene Anmeldung eingerichtet ist: Ohne Quell-IPs und ohne Anmeldung startet der Monitor in der Ersteinrichtung. Damit man sich nicht aussperrt, lehnt der Monitor das Speichern ab, wenn die eigene IP fehlt.

### Öffentliche Adresse

(`PUBLIC_URL`) Adresse, unter der der Monitor erreichbar ist, z. B. `https://backup-monitor.example.com`. Nötig für OIDC (Redirect-URI) und für Links in Benachrichtigungen (`{{link}}`).

### Anmeldung gültig

(`SESSION_DAYS`, Standard 7) So lange bleibt man angemeldet. Nach der Hälfte der Zeit verlängert sich die Sitzung bei Nutzung, außer bei OIDC: Dort ist nach Ablauf eine neue Anmeldung beim Anbieter nötig.

### Cookie nur über https

(`COOKIE_SECURE`, Standard „Automatisch“) Automatisch = nur über https, wenn die öffentliche Adresse mit https beginnt. „Nie“ nur für Tests im lokalen Netz ohne TLS.

## Anzeige

**Standard-Design** (`THEME`): gilt für alle, bis jemand unter „Darstellung“ ein anderes wählt. Siehe [themes.md](themes.md).

### Zeitzonen

- **Zeitzone der Anzeige** (`DISPLAY_TZ`): IANA-Name wie `Europe/Berlin`. Leer = Zeitzone des Containers (`TZ`), sonst UTC. Gilt auch für Zeitangaben in Benachrichtigungen und die Uhrzeit der täglichen Zusammenfassung.
- **Zeitzone der Proxmox-Hosts** (`SCHEDULE_TZ`): für die Berechnung der nächsten Läufe aus den Zeitplänen. Leer = wie die Anzeige.

### Fußzeile

(`FOOTER_TEXT`, Standard „Nur lesend.“) Freier Text unten auf jeder Seite, höchstens 200 Zeichen. Leer = kein Text.

## Bewertung

### Veraltet nach

(`STALE_HOURS`, Standard 26) Hat ein Gast mit Backup-Job so lange kein neues Backup, gilt er als veraltet: rot in der Übersicht, Meldung „Backup veraltet“. 26 h lassen bei täglichen Backups etwas Luft.

### Backups ohne PBS

Sichert ein Job per vzdump auf einen Storage ohne PBS (NFS, CIFS, Verzeichnis), sieht der Monitor dort keine Snapshots. Gehen **alle** aktiven Jobs eines Gasts auf solche Storages, zählt deshalb der letzte erfolgreiche vzdump-Lauf für diesen Gast als letztes Backup, aus dem Task-Log je Gast. Veraltet nach und Abweichungen je Gast gelten wie bei PBS. In der Liste der Gäste steht der Storage mit „ohne PBS“, die Spalte Snapshots zeigt „–“.

Typischer Fall: die VM des PBS selbst, die bewusst nicht auf den PBS gesichert wird. Bei wöchentlichem Job die Abweichung passend setzen, z. B. `200=192`.

Nach einem Neustart liest der Monitor die Task-Logs nach und nach. Solange dort noch ein neueres Backup stehen kann, gilt der Gast als „Unbekannt“.

Grenzen: Der Monitor sieht nur Läufe innerhalb der [Historie](#historie). Ob die Datei auf dem Storage noch existiert (Aufbewahrung, von Hand gelöscht), prüft er nicht. Hat ein Gast zusätzlich einen Job auf PBS, zählen wie bisher nur die PBS-Snapshots.

### Abweichungen je Gast

(`STALE_OVERRIDES`) Eigene Schwellwerte für einzelne Gäste, kommagetrennt als `VMID=Stunden`, z. B. `200=192` für ein wöchentliches Backup. `0` = nie veraltet.

### Historie

(`HISTORY_DAYS`, Standard 45) So viele Tage lädt der Monitor aus den Task-Archiven von PVE und PBS. Mehr Tage = mehr Last beim Start.

## Erweitert

Nur bei Bedarf ändern.

### Abfrageintervalle

| Feld | Variable | Standard |
|---|---|---|
| Laufende Tasks | `POLL_FAST` | 10 s |
| Task-Listen und Jobs | `POLL_TASKS` | 60 s |
| Gäste und Speicher | `POLL_CONFIG` | 300 s |
| Snapshot-Listen | `POLL_SNAPSHOTS` | 600 s |

Kürzere Intervalle zeigen Änderungen schneller, belasten PVE/PBS aber stärker. Snapshot-Listen sind auf großen Datastores teuer.

### Zeitlimits

| Feld | Variable | Standard |
|---|---|---|
| Je Anfrage | `REQUEST_TIMEOUT` | 10 s |
| Snapshot-Listen | `SNAPSHOT_TIMEOUT` | 120 s |

Langsame Datastores (z. B. über NFS) brauchen für Snapshot-Listen länger.

### Parallele Anfragen

(`MAX_PARALLEL`, Standard 4) Höchstens so viele gleichzeitige Anfragen je Instanz.

### Log-Level

(`LOG_LEVEL`, Standard `info`) `debug` zeigt jede Anfrage und abgewiesene Zugriffe, `warn` und `error` nur Probleme. Logs: `docker logs backup-monitor`.

## Umgebungsvariablen

Jede Einstellung hat eine gleichnamige Umgebungsvariable. **Die Variable hat
Vorrang:** Das Feld erscheint dann in der Oberfläche gesperrt („Umgebung“).
Leere Variablen zählen als nicht gesetzt. So lässt sich der Monitor auch ganz
ohne Oberfläche betreiben, z. B. per GitOps. Vorlage mit allen Variablen:
[`.env.example`](../.env.example).

| Variable | Bedeutung |
|---|---|
| `PVE_INSTANCES` | IDs der PVE-Instanzen, kommagetrennt (`homelab`). Gesetzt = Liste nur per Variable |
| `PVE_<ID>_ENDPOINTS` | `https://host:8006`, mehrere = Failover |
| `PVE_<ID>_FINGERPRINTS` | SHA-256 je Endpunkt, gleiche Reihenfolge (empfohlen) |
| `PVE_<ID>_TOKEN_ID` / `_TOKEN_SECRET` | `monitor@pve!backup-monitor` / Secret |
| `PVE_<ID>_LABEL` | Anzeigename |
| `PBS_INSTANCES`, `PBS_<ID>_ENDPOINT`, `_FINGERPRINT`, `_TOKEN_ID`, `_TOKEN_SECRET`, `_LABEL` | dasselbe für PBS (`https://host:8007`) |
| `TRUSTED_PROXIES`, `PUBLIC_URL`, `SESSION_DAYS`, `COOKIE_SECURE`, `OIDC_*` | Zugriff und Anmeldung, siehe [auth.md](auth.md) |
| `AUTH_LOCAL_USER` / `AUTH_LOCAL_PASSWORD_HASH` | fester Admin per Variable (Alternative zu Benutzern in der Oberfläche) |
| `THEME` | Standard-Design, siehe [themes.md](themes.md) |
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

### Von Variablen in die Oberfläche umziehen

Volume für `/data` einhängen,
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
Einstellungen an. Gehen dabei gespeicherte Zugriffsregeln verloren (OIDC,
erlaubte Quell-IPs), können sich nur noch lokale Benutzer anmelden. Gibt es
keine, bleibt der Monitor [gesperrt](troubleshooting.md#zugriff-gesperrt).
