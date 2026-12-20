# Architektur

```mermaid
flowchart LR
  B[Browser] -- HTTPS --> RP[Reverse Proxy]
  C[Prometheus / Dashboards] -- Token --> M
  RP -- HTTP :8080 --> M[PBS Monitor]
  M -- "HTTPS, Fingerprint, Audit-Token" --> PVE1[PVE-Node 1 :8006]
  M -. Failover .-> PVE2[PVE-Node 2 :8006]
  M -- "HTTPS, Fingerprint, Audit-Token" --> PBS[PBS :8007]
  M -- Meldungen --> N[Telegram / E-Mail / Webhook]
```

Im Container:

| Teil | Aufgabe | Code |
|---|---|---|
| Collector | fragt PVE und PBS in Stufen ab, hält alles im Speicher | `server/collect/` |
| API | `/api/*` und `/api/v1/*` für Oberfläche und Clients, `/metrics` | `server/api.ts`, `server/public-api.ts` |
| Anmeldung | lokal, OIDC, Reverse Proxy, API-Tokens | `server/auth/` |
| Einstellungen | `/data/settings.json`, Secrets verschlüsselt | `server/settings.ts`, `server/runtime.ts` |
| Benachrichtigungen | prüft alle 30 s auf neue Probleme | `server/notify/` |
| Frontend | Svelte 5, statisch ausgeliefert | `web/` |

## Grundsätze

- **Nur lesend:** ausschließlich GET-Anfragen an PVE und PBS, Tokens mit Audit-Rollen.
- **Keine Datenbank:** Die Historie kommt aus den Task-Archiven von PVE und PBS, alles liegt im Speicher. In `/data` liegen nur Einstellungen, Benutzer, hochgeladene Designs, der Zustand der Benachrichtigungen und die Schlüssel (`settings.key`, `session.key`).
- **Das Frontend fragt nie direkt PVE oder PBS,** es liest nur den Cache des Backends. Logs und Notizen werden erst beim Öffnen geladen, und nur für Tasks und Snapshots, die der Collector kennt.
- **Einstellungen ohne Neustart:** Werte aus der Oberfläche, darüber die Umgebungsvariablen (`server/config.ts`). Beim Speichern baut `server/runtime.ts` App und Collector neu auf. Instanzen mit unveränderter Verbindung behalten ihre Daten.
- **TypeScript durchgängig,** gemeinsame Typen in `shared/`. Node 26 führt die `.ts`-Dateien direkt aus (Type Stripping), ohne Build-Schritt fürs Backend.
- **Wenige Abhängigkeiten:** `hono`, `@hono/node-server`, `undici` (TLS-Pinning), `zod` (Konfiguration), `openid-client` (OIDC), `nodemailer` (E-Mail). Frontend ohne UI-Bibliothek und ohne CDN.

## Abfragen

Standardwerte, in den Einstellungen unter „Erweitert“ änderbar:

| Stufe | Intervall | Inhalt |
|---|---|---|
| fast | 10 s | Status und Log-Ende laufender Tasks, nur solange etwas läuft |
| tasks | 60 s | Task-Listen (inkrementell, alle 30 min vollständig), PBS-Job-Status, PVE-Nodes |
| config | 5 min | Gäste, Backup-Jobs, Storages, Datastores, Namespaces, Belegung, Remotes |
| snapshots | 10 min | Snapshot-Listen, zusätzlich 20 s nach dem Ende von Backup, Sync, Prune oder Verify |

## Zuordnung

- **Gast ↔ Backup-Gruppe:** über Typ und VMID.
- **PVE-Storage ↔ PBS-Instanz:** gleicher Fingerprint oder Host. Jobs auf Storages ohne PBS (NFS u. a.) bewerten den Gast über den letzten erfolgreichen Lauf, siehe [settings.md](settings.md#backups-ohne-pbs).
- **vzdump-Task ↔ Job:** Storage und Auswahl aus der ersten Logzeile, ersatzweise über den Zeitplan. PVE-Cluster-Jobs laufen auf jedem Node als eigener Task, ein Lauf fasst sie zusammen.
- **Nächster Lauf:** PVE und PBS liefern `next-run`. Fehlt der Wert, rechnet `server/schedule/calendar.ts` ihn aus dem Kalender-Event in `SCHEDULE_TZ`, inklusive Sommerzeit.

## Fehlertoleranz

Ist eine Instanz nicht erreichbar, bleiben ihre letzten Daten sichtbar, und ein Banner nennt Instanz, Fehler und Stand. Fällt ein PVE-Node aus, fragt der Monitor den nächsten. Fehler je Datenquelle werden einmal geloggt, nicht bei jedem Durchlauf.
