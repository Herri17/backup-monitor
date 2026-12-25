# Anmeldung und Zugriff

Der PBS Monitor zeigt Infrastruktur-Details (Gäste, Jobs, Datastores, Logs).
Er ist deshalb **nie ohne Anmeldung** erreichbar. Er kennt diese Betriebsarten:

| Betriebsart | Wann | Wer darf was |
|---|---|---|
| **Eigene Anmeldung** | lokale Benutzer und/oder OIDC eingerichtet | Admins: alles inklusive Einstellungen. Leser: nur die Übersicht |
| **Reverse Proxy** | keine eigene Anmeldung, `TRUSTED_PROXIES` gesetzt | Nur der Proxy (mit eigenem Login, z. B. Forward Auth) darf zugreifen. Jeder, der durch den Proxy kommt, ist Admin |
| **Ersteinrichtung** | frische Installation: nichts davon eingerichtet | Nur die Einrichtungsseite, nur aus dem lokalen Netz |
| **Demo** | `MOCK=1` ohne Anmeldung | alles, mit Beispieldaten |
| **Gesperrt** | gespeicherte Einstellungen unbrauchbar, kein lokaler Benutzer übrig | niemand ohne gültigen API-Token, bis sie [auf dem Server repariert](troubleshooting.md#zugriff-gesperrt) sind |

Alle Einstellungen dieser Seite gehen in der Oberfläche unter **Einstellungen →
Zugriff & Anmeldung** bzw. **Benutzer**, oder als Umgebungsvariable (die dann
Vorrang hat, siehe [settings.md → Umgebungsvariablen](settings.md#umgebungsvariablen)).

## Ersteinrichtung

Beim ersten Start ohne Benutzer, OIDC und `TRUSTED_PROXIES` zeigt der Monitor
eine Einrichtungsseite: Wer sie zuerst aufruft, legt das erste Admin-Konto an.

- Nur aus privaten Netzen (10/8, 172.16/12, 192.168/16, 100.64/10, Loopback,
  IPv6 ULA und link-local). Auch jede Station in `X-Forwarded-For`,
  `X-Real-IP` und `Forwarded` muss privat sein. Wer den Monitor versehentlich
  offen ins Internet stellt, wird so nicht von Fremden übernommen.
- Danach ist die Einrichtung geschlossen.
- Alternativ im Container anlegen (z. B. wenn der Monitor nur über einen
  öffentlichen Proxy erreichbar ist):

  ```sh
  docker exec -it backup-monitor node server/cli.ts user add admin
  ```

Die Ersteinrichtung braucht ein beschreibbares Volume für `/data`.

## Lokale Benutzer

Verwaltung unter **Einstellungen → Benutzer**: anlegen, Rolle (Admin/Leser)
ändern, Passwort setzen, löschen. Jeder lokale Benutzer ändert sein eigenes
Passwort unter **Mein Konto**.

- Passwörter mindestens 12 Zeichen, gespeichert als scrypt-Hash in
  `/data/settings.json`.
- Nach 10 Fehlversuchen von einer IP ist die Anmeldung 15 Minuten gesperrt.
  Falsche API-Tokens werden getrennt gezählt.
- Ein neues Passwort, eine geänderte Rolle oder ein gelöschtes Konto wirken
  sofort, auch auf bestehende Sitzungen.
- Es bleibt immer mindestens ein Admin. Das eigene Konto und die eigene
  Admin-Rolle lassen sich nicht entfernen.

Per CLI im Container (Notzugang, z. B. Passwort vergessen):

```sh
docker exec -it backup-monitor node server/cli.ts user list
docker exec -it backup-monitor node server/cli.ts user add <name> [viewer]
docker exec -it backup-monitor node server/cli.ts user password <name>
docker exec -it backup-monitor node server/cli.ts user remove <name>
```

Änderungen per CLI gelten nach spätestens einer Sekunde, ohne Neustart.

### Benutzer per Umgebungsvariable

Für Installationen ohne beschreibbares `/data` geht weiterhin ein fester
Admin per Variable. Er erscheint in der Benutzerliste als „Umgebung“ und ist
dort nicht änderbar.

```sh
docker run --rm -it ghcr.io/herri17/backup-monitor node server/cli.ts hash-password
AUTH_LOCAL_USER=admin
AUTH_LOCAL_PASSWORD_HASH=scrypt$32768$8$1$…   # in docker-compose.yml jedes $ als $$
```

## OIDC

1. Beim Anbieter eine Anwendung (Confidential Client, Authorization Code) anlegen:
   - **Redirect-URI:** `<öffentliche Adresse>/auth/oidc/callback`, z. B.
     `https://backup-monitor.example.com/auth/oidc/callback`. Die Einstellungsseite
     zeigt die genaue Adresse an.
   - **Scopes:** `openid profile email`, für Gruppen zusätzlich den Scope oder
     Claim, den der Anbieter dafür nutzt (authentik liefert `groups` mit `profile`).
2. In **Einstellungen → Zugriff & Anmeldung**: „Öffentliche Adresse“ setzen,
   dann im Abschnitt OIDC Issuer-URL, Client-ID und Client-Secret. Optional
   Gruppen mit Zugriff und Admin-Gruppen.

| Feld | Variable | Bedeutung |
|---|---|---|
| Öffentliche Adresse | `PUBLIC_URL` | Adresse, unter der Nutzer den Monitor aufrufen |
| Issuer-URL | `OIDC_ISSUER` | dort liegt `.well-known/openid-configuration`, nur `https://` |
| Client-ID / -Secret | `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | aus der Anwendung beim Anbieter |
| Text auf dem Anmeldeknopf | `OIDC_LABEL` | „Anmelden mit SSO“ |
| Gruppen mit Zugriff | `OIDC_ALLOWED_GROUPS` | leer = jeder Benutzer des Anbieters |
| Admin-Gruppen | `OIDC_ADMIN_GROUPS` | leer = jeder OIDC-Benutzer ist Admin |
| Scopes, Claims (Erweitert) | `OIDC_SCOPES`, `OIDC_USERNAME_CLAIM`, `OIDC_GROUPS_CLAIM` | Standard `openid profile email`, `preferred_username`, `groups` |

Ablauf: Authorization Code Flow mit PKCE, `state` und `nonce`. Das ID-Token wird
gegen die Schlüssel des Anbieters geprüft. Fehlen Benutzername oder Gruppen im
ID-Token, fragt der Monitor den Userinfo-Endpunkt.

## Lokale Anmeldung abschalten und wieder einschalten

Sind lokale Benutzer **und** OIDC eingerichtet, kann ein Admin die lokale
Anmeldung abschalten. Dann gilt nur noch OIDC, bestehende lokale Sitzungen enden
sofort.

- **In der Oberfläche:** Einstellungen → Zugriff & Anmeldung → „Lokale Anmeldung“.
- **Per CLI im Container** (z. B. wenn der OIDC-Anbieter ausgefallen ist):

  ```sh
  docker exec backup-monitor node server/cli.ts local-login enable
  docker exec backup-monitor node server/cli.ts local-login disable
  docker exec backup-monitor node server/cli.ts local-login status
  ```

Ohne eingerichtetes OIDC bleibt die lokale Anmeldung immer aktiv. So kann sich
niemand aussperren.

## Reverse Proxy

- **Erlaubte Quell-IPs** (`TRUSTED_PROXIES`) auf die IP des Proxys setzen. Dann
  nimmt der Monitor nur Anfragen vom Proxy (und Loopback) an, und die Sperre nach
  Fehlversuchen zählt pro Client-IP aus `X-Forwarded-For`. Gelesen wird von
  rechts bis zur ersten Adresse, die kein erlaubter Proxy ist. Bei mehreren
  Proxys hintereinander deshalb alle eintragen.
- Beim Speichern prüft der Monitor, dass die eigene Verbindung weiter erlaubt
  ist. Eine Liste, die einen selbst aussperrt, wird abgelehnt.
- **Ohne eigene Anmeldung** übernimmt der Proxy den Login. Jeder, der durch ihn
  kommt, darf auch die Einstellungen ändern. Die Fußzeile zeigt den Benutzer aus
  `X-authentik-username` bzw. `Remote-User`.
- **Mit eigener Anmeldung** gilt zusätzlich deren Login.
- Öffentliche Adresse (`PUBLIC_URL`) auf die Adresse setzen, unter der Nutzer
  den Monitor aufrufen.

## Sitzungen und Schutz

- Signiertes Cookie (HMAC-SHA256), `HttpOnly`, `SameSite=Lax`, bei `https` mit
  `Secure` und Präfix `__Host-`. Auf dem Server wird nichts gespeichert.
- Gültigkeit „Anmeldung gültig (Tage)“ (`SESSION_DAYS`, Standard 7). Lokale
  Sitzungen verlängern sich bei Nutzung, OIDC-Sitzungen nicht: Danach prüft der
  Anbieter Konto und Gruppen neu.
- Schlüssel: `SESSION_SECRET` (mindestens 32 Zeichen, nur als Variable) oder
  automatisch erzeugt in `/data/session.key`. Neuer Schlüssel = alle sind abgemeldet.
- Ändernde Anfragen nur von derselben Herkunft (`Origin`/`Sec-Fetch-Site`) und
  nur als JSON bzw. ZIP. Ein fremdes Formular kann also nichts auslösen, auch
  nicht im Proxy-Betrieb.
- Wird ein OIDC-Benutzer beim Anbieter gesperrt, bleibt seine Sitzung bis zum
  Ablauf gültig, höchstens also `SESSION_DAYS` nach der letzten Anmeldung. Sofort alle abmelden: `/data/session.key` löschen und neu starten.
