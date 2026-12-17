# Änderungen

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
