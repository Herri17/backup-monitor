# Fehlersuche

Logs: `docker logs backup-monitor`. Mehr Details mit Log-Level `debug` (Einstellungen → Erweitert).

## Proxmox

| Anzeige | Ursache | Prüfen |
|---|---|---|
| „Token abgelehnt (401)“ | Token-ID oder Secret falsch | Einstellungen → Proxmox → „Verbindung testen“, gibt es den Token in PVE/PBS? |
| „Keine Berechtigung für … (403)“ | ACL fehlt, oft nur beim Benutzer oder nur beim Token | `pveum user permissions …` bzw. `proxmox-backup-manager user permissions …`, siehe [proxmox.md](proxmox.md) |
| Historie leer, Jobs „noch nie“ | PBS-Token ohne `Audit` auf `/system/tasks` | ACL ergänzen |
| „Zertifikat passt nicht …“ | Zertifikat erneuert | Fingerprint neu auslesen |
| „… ist nicht erreichbar“ | Netz, Dienst oder Node aus | `curl -k https://<host>:8006/` vom Docker-Host |
| „HTML-Seite statt Proxmox-API“ | falscher Port oder kein Proxmox | PVE `:8006`, PBS `:8007` |
| Gast „Unbekannt“ | PBS (noch) nicht erreichbar | Banner oben, Logs |
| Gast mit Job auf NFS o. ä. „Unbekannt“ kurz nach dem Start | Task-Logs werden noch gelesen | einige Minuten warten |
| Gast mit Job auf NFS o. ä. „Kein Backup“ | kein erfolgreicher Lauf in der Historie, oder Job zusätzlich auf PBS | Historie des Jobs, [Backups ohne PBS](settings.md#backups-ohne-pbs) |
| Gast mit wöchentlichem Job „Veraltet“ | Schwellwert 26 h | Abweichung je Gast, z. B. `200=192` |
| „… antwortet nur teilweise. Nicht aktuell: Snapshots …“ | Snapshot-Liste dauert zu lange | Einstellungen → Erweitert → Zeitlimit „Snapshot-Listen“ erhöhen |

## Zugriff und Anmeldung

| Anzeige | Ursache | Prüfen |
|---|---|---|
| „Zugriff nur über den Reverse Proxy.“ | Aufruf nicht über den Proxy | erlaubte Quell-IPs (`TRUSTED_PROXIES`) |
| „Ersteinrichtung ist nur aus dem lokalen Netz möglich“ | Aufruf über öffentliche IP oder Proxy | aus dem LAN öffnen oder `docker exec -it backup-monitor node server/cli.ts user add admin` |
| „Zugriff gesperrt“, API antwortet 503 | gespeicherte Einstellungen unbrauchbar | [unten](#zugriff-gesperrt) |
| Passwort vergessen | | `docker exec -it backup-monitor node server/cli.ts user password <name>` |
| Lokale Anmeldung abgeschaltet, OIDC geht nicht | Anbieter ausgefallen | `docker exec backup-monitor node server/cli.ts local-login enable` |
| Nach Neustart abgemeldet | kein Volume für `/data` | Volume einhängen oder `SESSION_SECRET` setzen |
| API antwortet 401 | Token falsch, abgelaufen oder widerrufen | Einstellungen → API |
| API antwortet 403 | Token „Nur lesen“ bei einer Änderung, oder direkter Zugriff ohne Token | [api.md](api.md#antwortcodes) |

### Zugriff gesperrt

Der Monitor kann seine gespeicherten Zugriffsregeln nicht mehr lesen und bleibt
deshalb zu. Der Grund steht im Log: `settings.json` ist beschädigt, oder ein
gespeicherter Wert ist ungültig, meist weil `settings.key` fehlt oder
`SETTINGS_KEY` geändert wurde.

- **Am besten:** `settings.json` und `settings.key` im Volume aus einem Backup
  wiederherstellen und den Container neu starten.
- **Ohne Backup:** einen lokalen Admin anlegen, anmelden und die Einstellungen
  korrigieren. Ein Neustart ist nicht nötig. Eine beschädigte Datei bleibt als
  `settings.json.defekt` liegen.

  ```sh
  docker exec -it backup-monitor node server/cli.ts user add admin
  ```

Ein lokaler Benutzer schaltet die eigene Anmeldung ein. Wer vorher nur den
Login des Reverse Proxys genutzt hat, entfernt ihn nach der Reparatur wieder mit
`user remove admin`.

## Einstellungen und Daten

| Anzeige | Ursache | Prüfen |
|---|---|---|
| Einstellungen lassen sich nicht speichern, Log „/data ist nicht beschreibbar“ | Container `read_only` ohne Volume für `/data` | Volume für `/data` einhängen (siehe `compose.yaml`) |
| Feld gesperrt („Umgebung“) | Umgebungsvariable gesetzt, sie hat Vorrang | Variable entfernen, Container neu erstellen |
| Secrets „nicht entschlüsselbar“ im Log | `settings.key` bzw. `SETTINGS_KEY` geändert | Secrets in den Einstellungen neu eintragen |

## Benachrichtigungen

| Anzeige | Ursache | Prüfen |
|---|---|---|
| Telegram „HTTP 401“ | Bot-Token falsch | neu bei @BotFather holen |
| Telegram „chat not found“ | Bot kennt den Chat nicht | dem Bot einmal schreiben bzw. ihn in die Gruppe holen |
| „Verbindung fehlgeschlagen“, Zeitüberschreitung | Firewall, DNS | ausgehenden Zugang vom Container zum Ziel prüfen |
| Keine Meldung trotz Problem | Problem bestand schon vor dem Einrichten, oder wurde schon gemeldet | [notifications.md](notifications.md#ereignisse): jedes Problem nur einmal |
