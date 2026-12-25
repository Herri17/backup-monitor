# Benachrichtigungen

Der Monitor meldet Probleme per Telegram, E-Mail oder Webhook (eigenes JSON, Discord, Slack, Microsoft Teams, Home Assistant). Alles wird unter Einstellungen → Benachrichtigungen eingerichtet.

## Ereignisse

| Ereignis | Wann | Entwarnung |
|---|---|---|
| Job fehlgeschlagen | Ein Task (Backup, GC, Prune, Verify, Sync) endet mit Fehler, auf Wunsch auch mit Warnungen | wenn der nächste Lauf desselben Jobs erfolgreich ist |
| Backup veraltet | Ein Gast mit Backup-Job hat länger als den [Schwellwert](settings.md#veraltet-nach) kein Backup, oder noch gar keins | sobald ein neues Backup da ist |
| Quelle nicht erreichbar | PVE oder PBS antwortet nicht mehr (Token, Zertifikat, Netzwerk) | sobald sie wieder antwortet |
| Tägliche Zusammenfassung | einmal am Tag zur eingestellten Uhrzeit | – |

- Jedes Problem wird **einmal** gemeldet, nicht wiederholt. Was noch offen ist, steht in der täglichen Zusammenfassung.
- Der Monitor prüft alle 30 Sekunden. Läufe, die vor dem ersten Start der Benachrichtigungen endeten, werden nie gemeldet.
- Was schon gemeldet wurde, steht in `DATA_DIR/notify-state.json`. Ein Neustart wiederholt also nichts und verliert nichts.
- Pro Runde gehen höchstens 10 Meldungen raus (Schutz vor einer Flut, z. B. wenn ein ganzer Datastore ausfällt).
- Fehlgeschlagene Zustellungen werden zweimal wiederholt (nach 5 und 30 Sekunden). Der letzte Fehler steht beim Kanal.

## Kanäle

Beliebig viele Kanäle, jeder mit eigener Auswahl der Ereignisse. Bei „Job fehlgeschlagen“ kann jeder Kanal die letzten Zeilen des Task-Logs anhängen (5–200 Zeilen, Standard 30).

Ändert sich das Ziel (SMTP-Server, Port, Verschlüsselung oder der Server eines Webhooks mit eigenen Headern), das Passwort bzw. die Header erneut eingeben.

„Test senden“ prüft die Eingaben schon vor dem Speichern, das Papierflieger-Symbol in der Liste testet einen gespeicherten Kanal.

Geheimnisse (Bot-Token, SMTP-Passwort, Webhook-URL, Header) liegen verschlüsselt in `settings.json` und werden nie wieder angezeigt, nur ersetzt oder entfernt. Auch in Fehlermeldungen und Logs erscheinen sie nicht.

### Telegram

1. In Telegram **@BotFather** öffnen, `/newbot`, Namen vergeben. Er antwortet mit dem **Bot-Token** (`123456:ABC…`).
2. Dem Bot einmal schreiben (für Nachrichten an dich selbst) oder ihn in die Gruppe bzw. den Kanal holen (in Kanälen als Admin mit Recht „Nachrichten senden“).
3. **Chat-ID** herausfinden: `https://api.telegram.org/bot<token>/getUpdates` im Browser öffnen, nachdem du dem Bot geschrieben hast, und `chat.id` ablesen. Gruppen und Kanäle haben negative IDs (`-100…`). Öffentliche Kanäle gehen auch als `@kanalname`.
4. **Themen-ID** nur für Gruppen mit Themen: die Zahl in einem Nachrichtenlink `t.me/c/<gruppe>/<thema>/<nachricht>`.

Nachrichten kommen mit Symbol (🔴 Fehler, 🟠 Warnung, 🟢 Entwarnung), fettem Titel und Log als Codeblock. Telegram erlaubt 4096 Zeichen; ein langes Log wird vorne gekürzt, das Ende mit dem Fehler bleibt.

Der Monitor braucht Zugang zu `api.telegram.org` (HTTPS, Port 443).

### E-Mail

| Feld | Hinweis |
|---|---|
| SMTP-Server, Port | z. B. `smtp.example.com`, 587 |
| Verschlüsselung | STARTTLS (587), TLS (465) oder keine (nur im lokalen Netz, z. B. ein Relay) |
| Benutzername, Passwort | leer = ohne Anmeldung. Bei Google oder Microsoft 365 ein App-Passwort nutzen |
| Absender | `PBS Monitor <monitor@example.com>` |
| Empfänger | mehrere mit Komma trennen |

Die Mail ist reiner Text: Betreff = Titel, Inhalt = Text, darunter das Log.

### Webhook

| Format | Was gesendet wird |
|---|---|
| Eigenes JSON | die JSON-Vorlage mit Platzhaltern; Methode POST oder PUT; eigene Header, z. B. `Authorization: Bearer …` |
| Discord | Embed mit Titel, Text, Log und Farbe nach Schwere. URL: Kanal → Integrationen → Webhooks |
| Slack | `{"text": …}`. URL: Slack-App „Incoming Webhooks“ |
| Microsoft Teams | Adaptive Card. URL: in Teams einen Workflow „Beim Empfang einer Webhook-Anforderung posten“ anlegen (die alten Office-365-Connectoren laufen aus) |
| Home Assistant | alle Werte als JSON, siehe unten |

Die URL wird verschlüsselt gespeichert, weil sie bei Discord, Slack, Teams und Home Assistant selbst das Geheimnis ist.

**Eigenes JSON:** Platzhalter stehen in Anführungszeichen, ihr Inhalt wird passend maskiert. Zusätzlich zu den Platzhaltern der Texte gibt es `{{title}}`, `{{body}}` (fertige Texte), `{{log}}`, `{{event}}` (z. B. `failed`, `stale_resolved`, `test`) und `{{severity}}` (`error`, `warning`, `ok`, `info`). Standard:

```json
{
  "event": "{{event}}",
  "severity": "{{severity}}",
  "title": "{{title}}",
  "message": "{{body}}",
  "log": "{{log}}"
}
```

Beispiel für ntfy: Format „Eigenes JSON“, Methode POST, URL `https://ntfy.sh/` (bzw. der eigene Server), ggf. Header `Authorization: Bearer tk_…`:

```json
{ "topic": "backups", "title": "{{title}}", "message": "{{body}}", "priority": 4 }
```

### Home Assistant

1. In Home Assistant: Einstellungen → Automationen → neue Automation, Auslöser **Webhook**. Die Webhook-ID kopieren. „Nur lokal“ kann an bleiben, wenn der Monitor im selben Netz läuft.
2. Im Monitor: Kanal „Webhook“, Format „Home Assistant“, URL `http://<home-assistant>:8123/api/webhook/<webhook-id>`.
3. In der Automation stehen alle Werte unter `trigger.json`: `event`, `severity`, `title`, `message`, `log` und die Platzhalter des Ereignisses (`guest`, `job`, `status` …).

```yaml
triggers:
  - trigger: webhook
    webhook_id: pbs-monitor-xyz
    allowed_methods: [POST]
    local_only: true
actions:
  - action: notify.mobile_app_mein_handy
    data:
      title: "{{ trigger.json.title }}"
      message: "{{ trigger.json.message }}"
```

## Regeln

| Einstellung | Standard |
|---|---|
| „Job fehlgeschlagen“ für | alle Arten (Backup, Garbage Collection, Prune, Verify, Sync) |
| Auch bei Warnungen melden | an (z. B. vzdump „WARNINGS: 1“) |
| Entwarnung senden | an |
| Tägliche Zusammenfassung um | 07:00 in der [Anzeige-Zeitzone](settings.md#zeitzonen) |

Die erste Zusammenfassung kommt am Tag nach dem Einrichten, wenn die Uhrzeit beim Start schon vorbei war.

## Texte und Platzhalter

Jede Meldung hat einen Titel und einen Text mit Platzhaltern `{{name}}`. Die Liste der Platzhalter steht in der Oberfläche unter dem Textfeld. Eine Zeile, deren Platzhalter alle leer sind, fällt weg: `Betroffene Gäste: {{guests}}` erscheint also nur bei Backups mit betroffenen Gästen. „Standardtext“ setzt eine Meldung zurück.

| Meldung | Wichtige Platzhalter |
|---|---|
| Job fehlgeschlagen / wieder erfolgreich | `job`, `kind`, `result`, `status`, `guests`, `instance`, `node`, `start`, `duration`, `target`, `upid`, bei Entwarnung `previous` |
| Backup veraltet / wieder aktuell | `guest`, `vmid`, `name`, `last`, `threshold`, `instance` |
| Quelle nicht erreichbar / wieder erreichbar | `source`, `type`, `error`, `since` |
| Tägliche Zusammenfassung | `date`, `status`, `guests_ok`, `guests_stale`, `jobs_ok`, `jobs_warning`, `jobs_error`, `sources_ok`, `sources_total`, `problems` |
| alle | `time`, `link` (die [öffentliche Adresse](settings.md#öffentliche-adresse)) |

Standard für „Job fehlgeschlagen“:

```text
Titel: {{kind}} {{result}}: {{job}}
Status: {{status}}
Betroffene Gäste: {{guests}}
Wo: {{instance}} / {{node}}
Start: {{start}} · Dauer: {{duration}}
{{link}}
```

## Netzwerk

Der Container braucht ausgehend Zugang zum jeweiligen Ziel: `api.telegram.org:443`, den SMTP-Server, die Webhook-URL. Hängt er hinter einer Firewall, dort freigeben.

## API

Dieselben Einstellungen gibt es per [API](api.md#aktionen) (`/api/v1/notifications`, Admin-Token).
