# Änderungen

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
