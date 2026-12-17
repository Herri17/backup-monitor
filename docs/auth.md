# Anmeldung

Der PBS Monitor zeigt Infrastruktur-Details (Gäste, Jobs, Datastores, Logs).
Er darf deshalb **nie ohne Anmeldung** erreichbar sein. Drei Wege, kombinierbar:

| Weg | Variablen | Wann |
|---|---|---|
| **Lokale Anmeldung** | `AUTH_LOCAL_USER`, `AUTH_LOCAL_PASSWORD_HASH` | einfachster Weg, ein Konto |
| **OIDC** | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `PUBLIC_URL` | vorhandener Login-Dienst (authentik, Keycloak, Authelia, Pocket ID, …) |
| **Reverse Proxy mit Login** | `TRUSTED_PROXIES` | Login übernimmt der Proxy (z. B. Forward Auth). Der Monitor nimmt dann nur Anfragen vom Proxy an |

Sind weder `AUTH_LOCAL_*` noch `OIDC_*` gesetzt, hat der Monitor keine eigene
Anmeldung und schreibt beim Start eine Warnung, falls auch `TRUSTED_PROXIES`
leer ist.

## Lokale Anmeldung

1. Passwort-Hash erzeugen (mindestens 12 Zeichen, die Eingabe ist unsichtbar):

   ```sh
   docker run --rm -it ghcr.io/herri17/backup-monitor node server/cli.ts hash-password
   ```

2. In die Konfiguration:

   ```sh
   AUTH_LOCAL_USER=admin
   AUTH_LOCAL_PASSWORD_HASH=scrypt$32768$8$1$…
   ```

   In einer `docker-compose.yml` jedes `$` als `$$` schreiben. In einer
   `.env`-Datei (über `env_file:`) nicht nötig.

3. Volume für `/data` einhängen (siehe unten), sonst gilt die Anmeldung nur bis
   zum nächsten Neustart.

Der lokale Benutzer ist immer Admin. Nach 10 Fehlversuchen von einer IP ist der
Login für 15 Minuten gesperrt.

## OIDC

1. Beim Anbieter eine Anwendung (Confidential Client, Authorization Code) anlegen:
   - **Redirect-URI:** `<PUBLIC_URL>/auth/oidc/callback`, z. B.
     `https://backup-monitor.example.com/auth/oidc/callback`
   - **Scopes:** `openid profile email`, für Gruppen zusätzlich den Scope oder
     Claim, den der Anbieter dafür nutzt (authentik liefert `groups` mit `profile`)
2. Konfiguration:

   ```sh
   PUBLIC_URL=https://backup-monitor.example.com
   OIDC_ISSUER=https://sso.example.com/application/o/backup-monitor/
   OIDC_CLIENT_ID=…
   OIDC_CLIENT_SECRET=…
   OIDC_LABEL=SSO                      # Knopf „Anmelden mit SSO“
   OIDC_ADMIN_GROUPS=backup-admins     # optional, sonst ist jeder Admin
   OIDC_ALLOWED_GROUPS=backup-users,backup-admins   # optional, sonst darf jeder
   ```

   `OIDC_ISSUER` ist die Issuer-URL (dort liegt
   `.well-known/openid-configuration`). Nur `https://`.

Ablauf: Authorization Code Flow mit PKCE, `state` und `nonce`. Das ID-Token wird
gegen die Schlüssel des Anbieters geprüft. Fehlen Benutzername oder Gruppen im
ID-Token, fragt der Monitor den Userinfo-Endpunkt.

Benutzername: Claim `OIDC_USERNAME_CLAIM` (Standard `preferred_username`), sonst `sub`.
Gruppen: Claim `OIDC_GROUPS_CLAIM` (Standard `groups`).

## Lokale Anmeldung abschalten und wieder einschalten

Sind lokale Anmeldung **und** OIDC eingerichtet, kann ein Admin die lokale
Anmeldung abschalten. Dann gilt nur noch OIDC, bestehende lokale Sitzungen enden
sofort.

- **In der Oberfläche:** oben rechts „Einstellungen“ (nur für Admins) →
  „Lokale Anmeldung … erlauben“.
- **Per CLI im Container** (z. B. wenn der OIDC-Anbieter ausgefallen ist):

  ```sh
  docker exec backup-monitor node server/cli.ts local-login enable
  docker exec backup-monitor node server/cli.ts local-login disable
  docker exec backup-monitor node server/cli.ts local-login status
  ```

  Die Änderung gilt nach spätestens einer Sekunde, ohne Neustart.

Ohne eingerichtetes OIDC bleibt die lokale Anmeldung immer aktiv, egal was
gespeichert ist. So kann sich niemand aussperren.

Die Einstellung liegt in `/data/settings.json`. Dafür braucht der Container ein
beschreibbares Volume:

```yaml
services:
  backup-monitor:
    volumes:
      - backup-monitor-data:/data
volumes:
  backup-monitor-data:
```

## Sitzungen

- Signiertes Cookie (HMAC-SHA256), `HttpOnly`, `SameSite=Lax`, bei `https` mit
  `Secure` und Präfix `__Host-`. Auf dem Server wird nichts gespeichert.
- Gültigkeit `SESSION_DAYS` (Standard 7), wird bei Nutzung verlängert.
- Schlüssel: `SESSION_SECRET` (mindestens 32 Zeichen) oder automatisch erzeugt in
  `/data/session.key`. Neuer Schlüssel = alle sind abgemeldet.
- Änderungen (Einstellungen, Login, Logout) nur von derselben Herkunft
  (`Origin`-Prüfung zusätzlich zu `SameSite`).
- Wird ein OIDC-Benutzer beim Anbieter gesperrt, bleibt seine Sitzung bis zum
  Ablauf gültig. Sofort alle abmelden: `/data/session.key` löschen und neu starten.

## Hinter einem Reverse Proxy

- `PUBLIC_URL` auf die Adresse setzen, unter der Nutzer den Monitor aufrufen.
- `TRUSTED_PROXIES` auf die IP des Proxys setzen. Dann nimmt der Monitor nur
  Anfragen vom Proxy (und Loopback) an, und die Sperre nach Fehlversuchen
  zählt pro Client-IP aus `X-Forwarded-For`.
- Mit Forward Auth des Proxys (ohne eigene Anmeldung) zeigt die Fußzeile den
  Benutzer aus `X-authentik-username` bzw. `Remote-User`, aber nur bei Anfragen
  vom Proxy.
