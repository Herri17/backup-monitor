# Sicherheit

## Lücke melden

Bitte keine öffentlichen Issues für Sicherheitsprobleme. Melde sie direkt an den
Maintainer (GitHub: @Herri17) per privater Nachricht oder über
„Security → Report a vulnerability“, sofern aktiviert.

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

- Der Monitor braucht nur **lesende** API-Tokens (siehe README).
- Nie ohne Anmeldung ins Netz stellen: entweder lokaler Login / OIDC des Monitors
  oder ein Reverse Proxy mit eigener Anmeldung davor.
