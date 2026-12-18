# Entwicklung

Voraussetzungen: Node 26, npm, optional [gitleaks](https://github.com/gitleaks/gitleaks) für den Pre-Commit-Hook.

```sh
npm ci
git config core.hooksPath scripts/hooks   # Pre-Commit-Hook (gitleaks, noreply-Adresse)
npm run dev          # Backend mit Mock-Daten auf :8080
npm run dev:web      # Frontend mit Hot Reload auf :5173 (Proxy auf :8080)
npm run check        # tsc + svelte-check
npm test             # Vitest
npm run build        # Frontend nach dist/web
```

Pull Requests laufen durch Tests, Typprüfung, Image-Build und einen Secret-Scan über die ganze Historie. Regeln für Beiträge (keine echten Hostnamen, IPs oder Tokens, auch nicht in Tests): [SECURITY.md](../SECURITY.md).

## Mock-Daten

`MOCK=1` startet ohne Proxmox. `mock/fixtures/` enthält anonymisierte API-Antworten, die in ganzen Tagen verschoben werden, sodass der letzte nächtliche Lauf immer innerhalb der letzten 24 Stunden liegt. Enthalten sind:

- ein laufender Sync mit Fortschritt
- ein fehlgeschlagener Gast und ein Verify mit Warnung
- ein veralteter Gast und eine verwaiste VM
- ein geschützter Snapshot mit Notiz

`MOCK_DOWN=pbs`, `pve` oder `pve1` simuliert Ausfälle.

Eigene Mock-Daten: Rohdaten lesend erfassen und `node scripts/make-fixtures.ts <dir>` ausführen. **Vor dem Commit anonymisieren** (Gastnamen, IPs, Benutzer, Kommentare).

## Screenshots

Die Bilder in `docs/images/` stammen aus dem Mock-Modus (Design `neutral`, 1440 × 900 bzw. 390 × 844, Faktor 2). Beim Erneuern nur Mock-Daten und Beispieladressen (`example.com`, `192.0.2.0/24`) verwenden.

## Icons

`python3 scripts/make-icons.py web/public/themes` erzeugt die SVGs der eingebauten Designs.

## Release

1. Version in `package.json`, `package-lock.json` und `compose.yaml` anheben, `CHANGELOG.md` ergänzen.
2. Nach dem Merge Tag `vX.Y.Z` auf `main` setzen und pushen.
3. Der Workflow „Release“ baut `ghcr.io/herri17/backup-monitor:vX.Y.Z` und `latest` für amd64 und arm64.
