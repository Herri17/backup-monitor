<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/public/themes/neutral/logo-dark.svg">
    <img src="web/public/themes/neutral/logo-light.svg" width="88" alt="PBS Monitor">
  </picture>
</p>

<h1 align="center">PBS Monitor</h1>

<p align="center">
  <strong>Alle Backups aus Proxmox VE und Proxmox Backup Server auf einen Blick.</strong><br>
  Selbst gehostet, nur lesend, ohne Datenbank.
</p>

<p align="center">
  <a href="https://github.com/Herri17/backup-monitor/actions/workflows/test.yml"><img alt="Test" src="https://img.shields.io/github/actions/workflow/status/Herri17/backup-monitor/test.yml?branch=main&label=Test"></a>
  <a href="https://github.com/Herri17/backup-monitor/tags"><img alt="Version" src="https://img.shields.io/github/v/tag/Herri17/backup-monitor?label=Version&sort=semver"></a>
  <a href="LICENSE"><img alt="Lizenz MIT" src="https://img.shields.io/github/license/Herri17/backup-monitor?label=Lizenz"></a>
  <img alt="Proxmox VE 9 und PBS 4" src="https://img.shields.io/badge/Proxmox-VE%209%20%C2%B7%20PBS%204-E57000">
  <img alt="amd64 und arm64" src="https://img.shields.io/badge/Docker-amd64%20%C2%B7%20arm64-2496ED">
</p>

<p align="center">
  <a href="#funktionen">Funktionen</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#schnellstart">Schnellstart</a> ·
  <a href="#dokumentation">Dokumentation</a> ·
  <a href="#mitmachen">Mitmachen</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img src="docs/images/overview-light.png" alt="Übersicht mit laufendem Sync, Backup-Jobs und Zählern">
</picture>

## Warum?

Proxmox VE zeigt Backup-Jobs je Node, der Proxmox Backup Server zeigt Tasks und Snapshots je Datastore. Die eigentliche Frage beantwortet keiner von beiden auf einen Blick: **Hat jede VM und jeder Container ein aktuelles Backup, und ist heute Nacht etwas schiefgegangen?**

PBS Monitor sammelt dafür alle Backup-, Garbage-Collection-, Prune-, Verify- und Sync-Läufe aus PVE und PBS, ordnet sie Jobs und Gästen zu und meldet sich, wenn etwas fehlt.

## Funktionen

- 📊 **Übersicht:** laufende Tasks mit Fortschritt, letzter und nächster Lauf je Job, fehlgeschlagene Gäste, Belegung der Datastores. Eine Zeile oben sagt, ob alles in Ordnung ist.
- 🖥️ **Gäste:** jede VM und jeder Container mit letztem Backup und Zustand: gesichert, veraltet, kein Backup oder nicht eingeplant. Je Gast alle Snapshots aus allen Datastores mit Größe, Verify-Status, Verschlüsselung, Schutz, Notiz und Kopien. Backups per vzdump auf NFS & Co. (z. B. vom PBS selbst) zählen über den letzten erfolgreichen Lauf.
- 🕘 **Historie:** alle Läufe aus den Task-Archiven, filterbar nach Zeitraum, Art, Status, Job und Freitext, mit Log je Lauf.
- 🧹 **Verwaist:** Backup-Gruppen, deren VM oder Container es in PVE nicht mehr gibt.
- 🔔 **Benachrichtigungen:** Telegram, E-Mail und Webhooks (eigenes JSON, Discord, Slack, Teams, Home Assistant) bei fehlgeschlagenen Jobs, veralteten Backups und nicht erreichbaren Quellen. Jedes Problem einmal, mit Entwarnung und täglicher Zusammenfassung, auf Wunsch mit Log.
- 🔌 **API und Dashboards:** REST unter `/api/v1/` mit API-Tokens, eine Ampel für Homepage oder Home Assistant, Prometheus-Metriken unter `/metrics`, OpenAPI-Beschreibung.
- 🔐 **Anmeldung:** lokale Benutzer (Admin oder Leser), OIDC (authentik, Keycloak, Authelia, Pocket ID …) oder ein Reverse Proxy mit Login.
- ⚙️ **Alles in der Oberfläche:** Proxmox-Instanzen, Zugriff, Benutzer, Meldungen und Schwellwerte ohne Neustart einstellen. Wer lieber Dateien pflegt, nimmt Umgebungsvariablen.
- 🎨 **Designs:** hell und dunkel, zwei eingebaute Designs, eigene als ZIP hochladen. Auf dem Handy mit Tab-Leiste unten.
- 🛡️ **Nur lesend:** ausschließlich GET-Anfragen mit Audit-Tokens, TLS mit gepinnten Fingerprints, Secrets verschlüsselt, Container `read_only` ohne Capabilities.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/guests.png" alt="Gäste mit aufgeklappten Snapshots"><br><sub><b>Gäste:</b> Snapshots je Gast mit Ort, Größe und Verify</sub></td>
    <td width="50%"><img src="docs/images/history.png" alt="Historie aller Läufe"><br><sub><b>Historie:</b> alle Läufe mit Filtern und Log</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/settings-notifications.png" alt="Benachrichtigungen mit Telegram, Home Assistant und E-Mail"><br><sub><b>Benachrichtigungen:</b> Kanäle, Regeln und Texte</sub></td>
    <td width="50%"><img src="docs/images/settings-api.png" alt="API-Tokens und Schnittstellen"><br><sub><b>API:</b> Tokens mit Rechten, Prometheus und OpenAPI</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/mobile-overview.png" width="31%" alt="Übersicht auf dem Handy">
  &nbsp;
  <img src="docs/images/mobile-settings.png" width="31%" alt="Einstellungen auf dem Handy">
  &nbsp;
  <img src="docs/images/mobile-notifications.png" width="31%" alt="Benachrichtigungen auf dem Handy">
</p>

<sub>Alle Bilder aus dem Mock-Modus mit Beispieldaten.</sub>

## Schnellstart

**Ausprobieren ohne Proxmox,** mit Beispieldaten:

```sh
docker run --rm -p 8080:8080 -e MOCK=1 ghcr.io/herri17/backup-monitor:latest
```

Dann `http://localhost:8080` öffnen.

**Richtig einrichten:**

1. [`compose.yaml`](compose.yaml) in einen leeren Ordner legen und starten:

   ```sh
   docker compose up -d --wait
   ```

2. `http://<host>:8080` aus dem lokalen Netz öffnen und das erste Admin-Konto anlegen ([Ersteinrichtung](docs/auth.md#ersteinrichtung)).
3. Je einen Audit-Token in PVE und PBS anlegen ([Anleitung](docs/proxmox.md)) und unter **Einstellungen → Proxmox** eintragen. „Fingerprint abrufen“ und „Verbindung testen“ helfen dabei. Die Daten erscheinen ohne Neustart.
4. Für den Zugriff von außen einen Reverse Proxy mit HTTPS davorsetzen und unter **Einstellungen → Zugriff & Anmeldung** die öffentliche Adresse und optional OIDC eintragen.

Optional: [Benachrichtigungen](docs/notifications.md) einrichten und einen [API-Token](docs/api.md) für Prometheus oder das eigene Dashboard anlegen.

Die Einstellungen liegen im Volume unter `/data`. Ohne Volume gehen sie beim Neuerstellen des Containers verloren.

## Dokumentation

| Thema | Inhalt |
|---|---|
| [Proxmox anbinden](docs/proxmox.md) | Audit-Tokens für PVE und PBS, Fingerprints |
| [Einstellungen](docs/settings.md) | jedes Feld erklärt, Umgebungsvariablen, Umzug von `.env` in die Oberfläche |
| [Anmeldung](docs/auth.md) | Ersteinrichtung, lokale Benutzer, OIDC, Reverse Proxy |
| [Benachrichtigungen](docs/notifications.md) | Telegram, E-Mail, Webhooks, Home Assistant, Texte und Platzhalter |
| [API](docs/api.md) | Tokens, Endpunkte, Prometheus, Beispiele für Homepage und Home Assistant |
| [Designs](docs/themes.md) | eigene Designs mit Farben und Logos |
| [Architektur](docs/architecture.md) | Aufbau, Abfragen, Zuordnung von Tasks zu Jobs und Gästen |
| [Fehlersuche](docs/troubleshooting.md) | Meldungen, Ursachen und was zu prüfen ist |
| [Entwicklung](docs/development.md) | lokal starten, Mock-Daten, Tests, Release |
| [Änderungen](CHANGELOG.md) | was sich je Version geändert hat |

## Update

Images gibt es für jede Version als `ghcr.io/herri17/backup-monitor:vX.Y.Z`, dazu `latest` für die neueste. Im Betrieb eine feste Version eintragen.

1. Version in `compose.yaml` erhöhen.
2. `docker compose pull && docker compose up -d --wait`

Zurück geht es genauso mit der vorherigen Version. Was sich geändert hat, steht im [CHANGELOG](CHANGELOG.md).

## Sicherheit

Der Monitor kann in Proxmox nichts ändern, und die Oberfläche ist nie ohne Anmeldung erreichbar. Wie Lücken gemeldet werden und was für Beiträge gilt: [SECURITY.md](SECURITY.md).

## Mitmachen

Fehler und Ideen gerne als [Issue](https://github.com/Herri17/backup-monitor/issues). Für Pull Requests: [docs/development.md](docs/development.md). Die Oberfläche ist auf Deutsch.

## Lizenz

[MIT](LICENSE)
