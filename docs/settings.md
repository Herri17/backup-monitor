# Einstellungen

Alles lässt sich in der Oberfläche einstellen (Zahnrad oben rechts, nur für Admins). Gespeichert wird in `DATA_DIR/settings.json` im Volume. Secrets wie Token-Secrets, Passwörter und Webhook-URLs liegen dort verschlüsselt (AES-256-GCM, Schlüssel in `settings.key`).

Jedes Feld hat eine gleichnamige Umgebungsvariable (in Klammern). Ist sie gesetzt, gewinnt sie, und das Feld ist in der Oberfläche gesperrt („Umgebung“). Für den Umzug von Variablen in die Oberfläche gibt es `node server/cli.ts settings import-env`, siehe [README](../README.md#einstellungen).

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
- **Tokens:** nur Leserechte. Anleitung im [README](../README.md#api-tokens).
- „Verbindung testen“ ruft `/version` auf jedem Endpunkt ab.

Variablen: `PVE_INSTANCES`, `PVE_<ID>_LABEL`, `PVE_<ID>_ENDPOINTS`, `PVE_<ID>_FINGERPRINTS`, `PVE_<ID>_TOKEN_ID`, `PVE_<ID>_TOKEN_SECRET`, für PBS entsprechend mit `PBS_` und `ENDPOINT`/`FINGERPRINT` in der Einzahl.

## Zugriff

### Erlaubte Quell-IPs

(`TRUSTED_PROXIES`) Nur diese IPs dürfen den Monitor aufrufen, meist der Reverse Proxy. Loopback ist immer erlaubt, API-Clients mit gültigem [Token](api.md#tokens) ebenfalls. Leer = alle.

Ohne eigene Anmeldung gilt jeder, der über diese IPs kommt, als Admin (Betriebsart „Reverse Proxy“). Deshalb nie leeren, solange keine eigene Anmeldung eingerichtet ist: Ohne Quell-IPs und ohne Anmeldung startet der Monitor in der Ersteinrichtung. Damit man sich nicht aussperrt, lehnt der Monitor das Speichern ab, wenn die eigene IP fehlt.

### Öffentliche Adresse

(`PUBLIC_URL`) Adresse, unter der der Monitor erreichbar ist, z. B. `https://backup-monitor.example.com`. Nötig für OIDC (Redirect-URI) und für Links in Benachrichtigungen (`{{link}}`).

### Anmeldung gültig

(`SESSION_DAYS`, Standard 7) So lange bleibt man angemeldet. Nach der Hälfte der Zeit verlängert sich die Sitzung bei jeder Nutzung.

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
