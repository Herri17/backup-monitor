# Sicherheit

## Lücke melden

Bitte keine öffentlichen Issues für Sicherheitsprobleme. Melde sie vertraulich
über [Security → Report a vulnerability](https://github.com/Herri17/backup-monitor/security/advisories/new).
Hilfreich sind betroffene Version, Schritte zum Nachstellen und mögliche Folgen.

## Unterstützte Versionen

Korrekturen gibt es für die jeweils neueste Version. Ältere Versionen bitte
zuerst aktualisieren (siehe README → Update).

## Regeln für Beiträge

- Niemals echte Zugangsdaten, Tokens, Passwörter, Hostnamen, IP-Adressen oder
  TLS-Fingerprints committen, auch nicht in Tests, Mock-Daten oder Beispielen.
- Beispiele nutzen nur Dokumentationswerte: IPs aus `192.0.2.0/24`,
  `198.51.100.0/24`, `203.0.113.0/24`, Domains `example.com` / `home.arpa`,
  Fingerprints wie `AA:AA:…`.
- Lokale Konfiguration gehört in `.env` (per `.gitignore` ausgeschlossen).
- Einmal pro Klon den Pre-Commit-Hook aktivieren (braucht `gitleaks`):

  ```sh
  git config core.hooksPath scripts/hooks
  ```

- Jeder Push und jeder Pull Request läuft zusätzlich durch den Workflow
  „Secret-Scan“ (gitleaks über die ganze Historie, Regeln in `.gitleaks.toml`).

## Betrieb

- Der Monitor braucht nur **lesende** API-Tokens (siehe [docs/proxmox.md](docs/proxmox.md)).
- Nie ohne Anmeldung ins Netz stellen: entweder lokaler Login / OIDC des Monitors
  oder ein Reverse Proxy mit eigener Anmeldung davor.
- API-Tokens nur mit dem nötigen Recht anlegen (für Dashboards „Nur lesen“),
  mit Ablaufdatum, wo es geht. Sie werden nur als Hash gespeichert.
- `/data` enthält verschlüsselte Secrets und den Schlüssel dazu. Backups des
  Volumes entsprechend schützen, oder den Schlüssel per `SETTINGS_KEY` getrennt
  halten.
