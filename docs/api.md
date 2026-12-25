# API

Der Monitor hat eine JSON-API für eigene Dashboards, Skripte und Prometheus. Die Oberfläche nutzt dieselben Endpunkte.

- **Basis:** `https://<monitor>/api/v1/`
- **Format:** JSON, Zeitangaben in Unix-Sekunden (UTC)
- **Anmeldung:** API-Token im Header `Authorization: Bearer bmt_…`
- **Maschinenlesbar:** `GET /api/v1/openapi.json` (OpenAPI 3.1)

| Zweck | Endpunkt |
|---|---|
| Ampel für Dashboards | [`GET /api/v1/summary`](#summary) |
| Prometheus / Grafana | [`GET /metrics`](#prometheus) |
| Alle Daten im Detail | [Daten](#daten) |
| Änderungen (Admin-Token) | [Aktionen](#aktionen) |

## Tokens

Einstellungen → API → „Neuer Token“.

- **Nur lesen:** alle `GET`-Endpunkte.
- **Lesen und Ändern:** zusätzlich Einstellungen, Benachrichtigungen und „Aktualisieren“.
- Der Token wird **nur einmal** angezeigt. Gespeichert wird nur sein SHA-256-Hash.
- Optional mit Ablaufdatum. „Zuletzt benutzt“ wird höchstens stündlich gespeichert.
- Widerrufen wirkt sofort.
- Tokens und Benutzer lassen sich **nicht** per Token verwalten, nur im Browser.
- Nach 10 falschen Tokens von einer IP in 15 Minuten antwortet der Monitor mit `429`. Gültige Tokens und die Anmeldung mit Passwort gehen weiter.

```bash
curl -H "Authorization: Bearer $TOKEN" https://monitor.example.com/api/v1/summary
```

### Zugriff am Reverse Proxy vorbei

Sind [erlaubte Quell-IPs](settings.md#erlaubte-quell-ips) gesetzt (Reverse Proxy mit eigener Anmeldung davor), nimmt der Monitor Anfragen mit gültigem Token **auch direkt** an, z. B. `http://<container-ip>:8080/metrics`. So brauchen Prometheus oder Home Assistant keinen Umweg über die Anmeldung des Proxys. Ohne Token bleibt es bei `403`. Die Oberfläche selbst ist direkt nie erreichbar.

Je nach Netz ist dafür eine Firewall-Regel vom Client zum Container (Port 8080) nötig.

### Antwortcodes

| Code | Bedeutung |
|---|---|
| 200 | OK |
| 202 | Aktion gestartet |
| 400 | Ungültige Anfrage, Text in `error` |
| 401 | Token fehlt, falsch oder abgelaufen |
| 403 | Nicht erlaubt: Lese-Token bei Änderung, Token-Verwaltung per Token, direkter Zugriff ohne Token |
| 404 | Unbekannt (Gast, Task, Snapshot) |
| 413 | Anfrage größer als 1 MB (Design-Upload: 2 MB) |
| 429 | Zu viele Fehlversuche, siehe `Retry-After` |
| 502 | PVE/PBS hat nicht geantwortet (nur bei Logs und Notizen, die live abgefragt werden) |
| 503 | Monitor [gesperrt](troubleshooting.md#zugriff-gesperrt), gespeicherte Einstellungen unbrauchbar |

Fehler kommen immer als `{"error": "Text"}`.

## Summary

`GET /api/v1/summary`: eine Ampel mit Zählern und lesbaren Problemen. Gedacht für Homepage, Homarr, Dashy oder einen REST-Sensor in Home Assistant.

```json
{
  "status": "error",
  "generatedAt": 1797533136,
  "sources": { "total": 2, "ok": 2, "down": 0 },
  "guests": { "total": 17, "ok": 14, "stale": 1, "none": 0, "unscheduled": 2, "unknown": 0 },
  "jobs": { "total": 13, "running": 1, "ok": 9, "warning": 1, "error": 0, "unknown": 2 },
  "running": 1,
  "orphans": 1,
  "lastBackup": 1797465676,
  "problems": [
    { "type": "guest", "severity": "error", "text": "112 ebooks: Backup älter als 26 h" },
    { "type": "job", "severity": "warning", "text": "Backup „Täglich“ mit Warnungen: WARNINGS: 1" }
  ]
}
```

| Feld | Bedeutung |
|---|---|
| `status` | `ok`, `warning` (Warnungen, Quelle teilweise nicht aktuell) oder `error` (Job fehlgeschlagen, Gast veraltet oder ohne Backup, Quelle nicht erreichbar) |
| `guests.stale` / `guests.none` | veraltet / Job vorhanden, aber kein Backup |
| `guests.unscheduled` | Gast ohne Backup-Job |
| `jobs.*` | aktivierte Jobs nach Zustand des letzten Laufs |
| `lastBackup` | neuestes Backup irgendeines Gasts |
| `orphans` | Backup-Gruppen ohne Gast in PVE |

### Home Assistant

```yaml
# configuration.yaml
rest:
  - resource: http://192.0.2.20:8080/api/v1/summary
    headers:
      Authorization: !secret backup_monitor_token   # "Bearer bmt_…"
    scan_interval: 120
    sensor:
      - name: Backups
        value_template: "{{ value_json.status }}"
        json_attributes: [guests, jobs, problems, lastBackup]
```

### Homepage (gethomepage.dev)

```yaml
- PBS Monitor:
    href: https://backup-monitor.example.com
    widget:
      type: customapi
      url: http://192.0.2.20:8080/api/v1/summary
      headers:
        Authorization: Bearer bmt_…
      mappings:
        - field: status
          label: Status
        - field: { guests: stale }
          label: Veraltet
        - field: { jobs: error }
          label: Fehler
```

## Prometheus

`GET /metrics` (auch `/api/v1/metrics`) im Prometheus-Textformat. Wird aus dem Zwischenspeicher erzeugt, ein Abruf fragt PVE/PBS also nicht ab. Ein Abfrageintervall von 60 s reicht.

```yaml
# prometheus.yml
scrape_configs:
  - job_name: backup-monitor
    scrape_interval: 60s
    authorization:
      credentials: bmt_…
    static_configs:
      - targets: ['192.0.2.20:8080']
```

| Metrik | Labels | Bedeutung |
|---|---|---|
| `backup_monitor_up` | | 1, solange der Monitor läuft |
| `backup_monitor_source_up` | source, instance, label | 1 = PVE/PBS antwortet vollständig |
| `backup_monitor_source_state` | …, state | ok, stale, down, pending (1 = aktuell) |
| `backup_monitor_source_last_ok_timestamp_seconds` | source, instance, label | letzte erfolgreiche Abfrage |
| `backup_monitor_guest_last_backup_timestamp_seconds` | instance, vmid, name, type | neuestes Backup des Gasts |
| `backup_monitor_guest_snapshots` | instance, vmid, name, type | Anzahl Snapshots |
| `backup_monitor_guest_health` | …, health | ok, stale, none, unscheduled, unknown (1 = aktuell) |
| `backup_monitor_guest_stale_threshold_hours` | instance, vmid, name, type | Schwellwert (0 = nie veraltet) |
| `backup_monitor_guests` | health | Anzahl Gäste je Zustand |
| `backup_monitor_job_state` | key, kind, source, instance, job, label, target, state | Zustand des Jobs (1 = aktuell) |
| `backup_monitor_job_enabled` | key, … | 1 = aktiv |
| `backup_monitor_job_last_run_timestamp_seconds` | key, … | Start des letzten Laufs |
| `backup_monitor_job_last_run_end_timestamp_seconds` | key, … | Ende des letzten Laufs |
| `backup_monitor_job_last_run_duration_seconds` | key, … | Dauer des letzten Laufs |
| `backup_monitor_job_last_run_success` | key, … | 1 = ohne Fehler und Warnung |
| `backup_monitor_job_next_run_timestamp_seconds` | key, … | nächster geplanter Lauf |
| `backup_monitor_jobs` | state | Anzahl aktiver Jobs je Zustand |
| `backup_monitor_datastore_total_bytes` / `_used_bytes` / `_avail_bytes` | pbs, store | Belegung |
| `backup_monitor_datastore_estimated_full_timestamp_seconds` | pbs, store | Schätzung von PBS, wann voll |
| `backup_monitor_tasks_running` | | laufende Tasks |
| `backup_monitor_orphan_groups` | | Backup-Gruppen ohne Gast |

Beispiele für Alarme:

```promql
# Backup älter als 26 h
time() - backup_monitor_guest_last_backup_timestamp_seconds > 26 * 3600
# letzter Lauf eines aktiven Jobs fehlgeschlagen
backup_monitor_job_last_run_success == 0 and on(key) backup_monitor_job_enabled == 1
# Datastore zu 90 % voll
backup_monitor_datastore_used_bytes / backup_monitor_datastore_total_bytes > 0.9
```

## Daten

Alle Endpunkte mit Lese-Token. Die Antworten enthalten `generatedAt`: Stand der Daten.

| Endpunkt | Inhalt |
|---|---|
| `GET /api/v1/health` | `{"ok": true}`, ohne Token (für Docker-Healthchecks) |
| `GET /api/v1/status` | Quellen und Zähler, wie in der Kopfzeile der Oberfläche |
| `GET /api/v1/sources` | Zustand aller PVE/PBS: `state` (`ok`, `stale`, `down`, `pending`), `lastOk`, `error`, `failing`, Version, Nodes |
| `GET /api/v1/jobs` | alle Jobs (Backup, GC, Prune, Verify, Sync) mit Zeitplan, nächstem, letztem und laufendem Lauf; dazu laufende Tasks und Datastores |
| `GET /api/v1/tasks` | Historie der Tasks, neueste zuerst, filterbar (siehe unten) |
| `GET /api/v1/log?source=pve&instance=homelab&upid=UPID:…&tail=300` | Ende des Task-Logs (live von PVE/PBS, nur für bekannte Tasks) |
| `GET /api/v1/guests` | alle Gäste mit `health`, `latest`, `snapshotCount`, `staleHours`, `jobs`; bei Backups ohne PBS zusätzlich `externalStorages` ([Bewertung](settings.md#backups-ohne-pbs)) |
| `GET /api/v1/guests/{instance}/{vmid}/snapshots` | Snapshots eines Gasts über alle Datastores |
| `GET /api/v1/groups/{type}/{id}/snapshots` | Snapshots einer Backup-Gruppe (`vm`, `ct`, `host`) |
| `GET /api/v1/orphans` | Backup-Gruppen ohne Gast in PVE |
| `GET /api/v1/datastores` | Datastores mit Größe, Belegung, Namespaces |
| `GET /api/v1/notes?pbs=…&store=…&ns=…&type=vm&id=101&time=…` | Notiz eines Snapshots |
| `GET /api/v1/themes` | verfügbare Designs, ohne Token |

Filter für `/api/v1/tasks`:

| Parameter | Beispiel | Bedeutung |
|---|---|---|
| `kind` | `backup,sync` | Arten: `backup`, `gc`, `prune`, `verify`, `sync` |
| `state` | `error,warning` | `running`, `ok`, `warning`, `error`, `unknown` |
| `from`, `to` | `1797400000` | Start zwischen (Unix-Sekunden) |
| `job` | `pve:homelab:backup:backup-ce5d` | Job-Schlüssel aus `/jobs` |
| `instance` | `homelab` | Instanz |
| `q` | `101` | Freitext: UPID, Node, VMID, Status |
| `offset`, `limit` | `0`, `500` | Seiten, `limit` höchstens 5000 |

```bash
# fehlgeschlagene Backups der letzten 7 Tage
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://monitor.example.com/api/v1/tasks?kind=backup&state=error&from=$(( $(date +%s) - 604800 ))" | jq '.tasks[] | {start, node, statusText}'
```

## Aktionen

Nur mit Token „Lesen und Ändern“ (oder als Admin im Browser).

| Endpunkt | Wirkung |
|---|---|
| `POST /api/v1/refresh` | ruft sofort alles neu von PVE/PBS ab, antwortet `202` |
| `POST /api/v1/notifications/test` | Body `{"id": "<kanal-id>"}`: Testnachricht über einen gespeicherten Kanal |
| `GET /api/v1/notifications` | Kanäle (ohne Secrets), Regeln, Texte |
| `PUT /api/v1/notifications` | speichert Kanäle, Regeln, Texte (Format wie `GET`, Secrets: fehlt = behalten, `""` = löschen; bei neuem Ziel mitschicken) |
| `GET /api/v1/settings` | alle Einstellungen (Secrets nur als „gesetzt“) |
| `PUT /api/v1/settings` | `{"values": {"STALE_HOURS": "30"}}`, wirkt ohne Neustart. Ändert sich das Ziel eines gespeicherten Secrets (Adresse, Fingerprint, Issuer), das Secret mitschicken, sonst `400` |
| `POST /api/v1/settings/test` | Verbindung zu PVE/PBS testen |

`POST` braucht `Content-Type: application/json` (oder keinen Body).

```bash
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://monitor.example.com/api/v1/refresh
```

Nur im Browser: Tokens (`/api/v1/tokens`), Benutzer (`/api/v1/users`), Designs hochladen.

## Stabilität

Alles unter `/api/v1/` bleibt kompatibel: Felder kommen hinzu, aber keine verschwinden oder ändern ihre Bedeutung. Brechende Änderungen bekämen `/api/v2/`. Die Pfade ohne `v1` (`/api/status` …) nutzt die Oberfläche; sie sind gleich, aber nicht zugesagt.
