# Proxmox anbinden

Der Monitor braucht je einen API-Token in Proxmox VE und im Proxmox Backup Server, beide nur mit Audit-Rechten. Er stellt ausschließlich GET-Anfragen und kann nichts starten, stoppen oder ändern.

Bei Tokens mit Privilege Separation gilt die Schnittmenge aus den Rechten von Benutzer und Token. Deshalb bekommen **beide** die ACL.

## API-Tokens

### Proxmox VE

Rolle `PVEAuditor`, auf einem Node des Clusters:

```sh
pveum user add monitor@pve --comment "PBS Monitor (nur lesend)"
pveum acl modify / --users monitor@pve --roles PVEAuditor
pveum user token add monitor@pve backup-monitor --privsep 1 --comment "PBS Monitor"
pveum acl modify / --tokens 'monitor@pve!backup-monitor' --roles PVEAuditor
```

Das Secret (`value`) wird nur einmal angezeigt. Direkt in die Einstellungen übernehmen und im Passwortmanager ablegen.

`PVEAuditor` auf `/` enthält `Sys.Audit`, `VM.Audit`, `Datastore.Audit`, `Pool.Audit` und `SDN.Audit`. Damit sind Backup-Jobs, Storages, Gäste, Tasks und Task-Logs anderer Benutzer lesbar, Schreibrechte gibt es keine. Der Benutzer braucht kein Passwort.

Prüfen:

```sh
pveum user permissions 'monitor@pve!backup-monitor' --path /
```

### Proxmox Backup Server

Rollen `DatastoreAudit` und `Audit`:

```sh
proxmox-backup-manager user create monitor@pbs --comment "PBS Monitor (nur lesend)"
proxmox-backup-manager user generate-token monitor@pbs backup-monitor

for id in monitor@pbs 'monitor@pbs!backup-monitor'; do
  proxmox-backup-manager acl update /datastore    DatastoreAudit --auth-id "$id"
  proxmox-backup-manager acl update /system/tasks Audit          --auth-id "$id"
  proxmox-backup-manager acl update /remote       Audit          --auth-id "$id"
done
```

| Pfad | Rolle | Wofür |
|---|---|---|
| `/datastore` | `DatastoreAudit` | Datastores, Namespaces, Snapshots, Notizen, Belegung, GC-, Prune-, Verify- und Sync-Status |
| `/system/tasks` | `Audit` | Tasks und Logs anderer Benutzer (GC, Prune, Verify und Sync laufen als `root@pam`) |
| `/remote` | `Audit` | Remotes (Name, Host) für Sync-Jobs, ohne Passwörter |

Ohne `/system/tasks` sieht der Token nur seine eigenen Tasks, Historie und Fortschritt bleiben dann leer.

Prüfen:

```sh
proxmox-backup-manager user permissions 'monitor@pbs!backup-monitor' --path /datastore/<datastore>
```

## In den Einstellungen eintragen

Einstellungen → Proxmox → „Proxmox VE hinzufügen“ bzw. „Proxmox Backup Server hinzufügen“:

- **Endpunkte:** PVE `https://<node>:8006`, bei einem Cluster alle Nodes (Failover). PBS `https://<host>:8007`.
- **Token-ID** und **Secret** aus den Befehlen oben.
- **Fingerprint:** siehe unten.
- „Verbindung testen“ ruft `/version` auf jedem Endpunkt ab.

Die Daten erscheinen ohne Neustart. Alle Felder erklärt: [settings.md](settings.md#proxmox).

## Zertifikats-Fingerprints

PVE und PBS nutzen meist selbst signierte Zertifikate. Der Monitor pinnt den SHA-256-Fingerprint je Endpunkt, so wie PVE es bei PBS-Storages macht. Eine Option „Zertifikat nicht prüfen“ gibt es nicht. Ohne Fingerprint prüft er gegen die System-CAs (für Zertifikate von Let's Encrypt o. ä.).

„Fingerprint abrufen“ liest den Wert direkt vom Server. Ihn danach mit der Proxmox-Oberfläche oder diesen Befehlen vergleichen:

```sh
# PVE, je Node (bei eigenem Zertifikat pveproxy-ssl.pem statt pve-ssl.pem)
openssl x509 -in /etc/pve/local/pve-ssl.pem -noout -fingerprint -sha256
# PBS
proxmox-backup-manager cert info | grep -i fingerprint
```

Nach einer Zertifikatserneuerung meldet der Monitor „Zertifikat passt nicht zum hinterlegten Fingerprint“. Dann den neuen Wert eintragen.

## Versionen

Getestet mit Proxmox VE 9.2 und Proxmox Backup Server 4.2. Nach Major-Updates kurz prüfen, ob alle Jobs, Läufe und Snapshots erscheinen.
