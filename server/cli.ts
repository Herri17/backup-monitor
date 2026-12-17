// Command line tools, also inside the container:
//   docker exec -it backup-monitor node server/cli.ts <command>
//
//   hash-password              ask for a password, print the hash for AUTH_LOCAL_PASSWORD_HASH
//   local-login status         show whether the local login is switched on
//   local-login enable         switch the local login on again (e.g. after an OIDC outage)
//   local-login disable        switch it off (only effective with OIDC configured)
//   user list                  local users and roles
//   user add <name> [viewer]   add a user (admin unless "viewer"), asks for the password
//   user password <name>       set a new password (e.g. when locked out)
//   user remove <name>         delete a user
//   settings import-env [--dry-run]
//                              copy every setting set as environment variable into
//                              DATA_DIR/settings.json (secrets encrypted), so the
//                              variables can be removed afterwards. Prints key names only.

import { stdin, stdout } from 'node:process';
import { hashPassword } from './auth/password.ts';
import { ConfigError, loadConfig, mergeEnv, setEnv } from './config.ts';
import { FIELD_KEYS, SECRET_FIELDS, instanceKeys, listKey, type InstanceType } from './settings-schema.ts';
import { SettingsStore, USER_NAME, type StoredUser } from './settings.ts';

const DATA_DIR = process.env.DATA_DIR?.trim() || '/data';

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      // piped: first line of stdin
      let buf = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (d) => (buf += d));
      stdin.on('end', () => resolve(buf.split(/\r?\n/)[0] ?? ''));
      stdin.on('error', reject);
      return;
    }
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (c === '\u0003') {
          stdin.setRawMode(false);
          stdout.write('\n');
          process.exit(130);
        }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on('data', onData);
  });
}

/** Keys of the environment that the settings page can hold. */
function importableKeys(env: Record<string, string>): string[] {
  const keys = new Set<string>([...FIELD_KEYS].filter((k) => env[k] !== undefined));
  for (const t of ['pve', 'pbs'] as InstanceType[]) {
    const list = env[listKey(t)];
    if (!list) continue;
    keys.add(listKey(t));
    for (const id of list.split(',').map((x) => x.trim()).filter(Boolean)) {
      for (const k of instanceKeys(t, id)) if (env[k] !== undefined) keys.add(k);
    }
  }
  return [...keys].sort();
}

function importEnv(dryRun: boolean): number {
  const env = setEnv(process.env);
  const keys = importableKeys(env);
  const hasUser = Boolean(env.AUTH_LOCAL_USER && env.AUTH_LOCAL_PASSWORD_HASH);
  if (keys.length === 0 && !hasUser) {
    console.log('Keine übernehmbaren Variablen gesetzt.');
    return 0;
  }
  const isSecret = (k: string) => SECRET_FIELDS.has(k) || k.endsWith('_TOKEN_SECRET');

  // The result must be a valid configuration on its own (without these variables).
  const rest: Record<string, string> = { ...env };
  for (const k of [...keys, 'AUTH_LOCAL_USER', 'AUTH_LOCAL_PASSWORD_HASH']) delete rest[k];
  const plain = Object.fromEntries(keys.map((k) => [k, env[k]!]));
  try {
    loadConfig(mergeEnv(rest, plain));
  } catch (e) {
    console.error(`Nicht übernommen, die Werte ergäben keine gültige Konfiguration: ${e instanceof ConfigError ? e.message : String(e)}`);
    return 1;
  }

  const store = new SettingsStore(DATA_DIR, { keySecret: env.SETTINGS_KEY });
  const current = store.get();
  console.log(`${dryRun ? 'Würde übernehmen' : 'Übernehme'} nach ${store.file}:`);
  for (const k of keys) {
    const before = k in current.values || k in current.secrets ? ' (ersetzt gespeicherten Wert)' : '';
    console.log(`  ${k}${isSecret(k) ? ' (Secret, verschlüsselt)' : ''}${before}`);
  }
  const user = env.AUTH_LOCAL_USER;
  const userExists = Boolean(user && current.users.some((u) => u.name === user));
  if (hasUser) console.log(`  Benutzer ${user} (Admin, aus AUTH_LOCAL_USER/AUTH_LOCAL_PASSWORD_HASH)${userExists ? ' – existiert schon, bleibt unverändert' : ''}`);
  if (dryRun) return 0;
  if (!store.writable()) {
    console.error(`Nicht gespeichert: ${DATA_DIR} ist nicht beschreibbar. Volume für /data einhängen.`);
    return 1;
  }

  const values = { ...current.values };
  const secrets = { ...current.secrets };
  for (const k of keys) {
    if (isSecret(k)) {
      secrets[k] = store.encrypt(env[k]!);
      delete values[k];
    } else {
      values[k] = env[k]!;
      delete secrets[k];
    }
  }
  const users = hasUser && !userExists ? [...current.users, { name: user!, hash: env.AUTH_LOCAL_PASSWORD_HASH!, role: 'admin' as const }] : current.users;
  store.set({ values, secrets, users });
  console.log(`Fertig: ${keys.length} Werte${hasUser && !userExists ? ' und 1 Benutzer' : ''} gespeichert.`);
  console.log('Solange die Variablen gesetzt sind, haben sie Vorrang und die Felder bleiben gesperrt. Jetzt aus der Umgebung entfernen und den Container neu erstellen.');
  return 0;
}

async function main(): Promise<number> {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'hash-password') {
    const pw = await readHidden('Passwort: ');
    if (pw.length < 12) {
      console.error('Mindestens 12 Zeichen.');
      return 1;
    }
    if (stdin.isTTY && (await readHidden('Wiederholen: ')) !== pw) {
      console.error('Die Eingaben stimmen nicht überein.');
      return 1;
    }
    console.log(await hashPassword(pw));
    return 0;
  }
  if (cmd === 'local-login') {
    const store = new SettingsStore(DATA_DIR);
    if (arg === 'status') {
      console.log(`Lokale Anmeldung: ${store.get().localLoginEnabled ? 'an' : 'aus'} (${store.file})`);
      return 0;
    }
    if (arg === 'enable' || arg === 'disable') {
      try {
        store.set({ localLoginEnabled: arg === 'enable' });
      } catch (e) {
        console.error(`Nicht gespeichert: ${DATA_DIR} ist nicht beschreibbar (${String(e)})`);
        return 1;
      }
      console.log(`Lokale Anmeldung ${arg === 'enable' ? 'eingeschaltet' : 'abgeschaltet'}. Gilt sofort, ohne Neustart.`);
      if (arg === 'disable') console.log('Hinweis: Ohne eingerichtetes OIDC bleibt die lokale Anmeldung trotzdem aktiv.');
      return 0;
    }
  }
  if (cmd === 'settings' && arg === 'import-env') {
    return importEnv(process.argv.includes('--dry-run'));
  }
  if (cmd === 'user') {
    const store = new SettingsStore(DATA_DIR);
    const name = process.argv[4];
    const users = store.get().users;
    const save = (list: StoredUser[], msg: string) => {
      try {
        store.set({ users: list });
      } catch (e) {
        console.error(`Nicht gespeichert: ${DATA_DIR} ist nicht beschreibbar (${String(e)})`);
        return 1;
      }
      console.log(`${msg} Gilt sofort, ohne Neustart.`);
      return 0;
    };
    const askPassword = async (): Promise<string | undefined> => {
      const pw = await readHidden('Passwort: ');
      if (pw.length < 12) {
        console.error('Mindestens 12 Zeichen.');
        return undefined;
      }
      if (stdin.isTTY && (await readHidden('Wiederholen: ')) !== pw) {
        console.error('Die Eingaben stimmen nicht überein.');
        return undefined;
      }
      return pw;
    };
    if (arg === 'list') {
      if (users.length === 0) console.log(`Keine lokalen Benutzer in ${store.file}`);
      for (const u of users) console.log(`${u.name}\t${u.role}`);
      return 0;
    }
    if (arg === 'add' && name) {
      if (!USER_NAME.test(name)) {
        console.error('Benutzername: 1–64 Zeichen, Buchstaben, Ziffern, . _ @ -');
        return 1;
      }
      if (users.some((u) => u.name === name)) {
        console.error('Benutzer existiert bereits.');
        return 1;
      }
      const pw = await askPassword();
      if (!pw) return 1;
      const role = process.argv[5] === 'viewer' ? 'viewer' : 'admin';
      return save([...users, { name, hash: await hashPassword(pw), role }], `Benutzer ${name} (${role}) angelegt.`);
    }
    if (arg === 'password' && name) {
      const u = users.find((x) => x.name === name);
      if (!u) {
        console.error('Unbekannter Benutzer.');
        return 1;
      }
      const pw = await askPassword();
      if (!pw) return 1;
      const hash = await hashPassword(pw);
      return save(
        users.map((x) => (x.name === u.name ? { ...x, hash } : x)),
        `Passwort für ${name} gesetzt, bestehende Anmeldungen enden.`,
      );
    }
    if (arg === 'remove' && name) {
      if (!users.some((u) => u.name === name)) {
        console.error('Unbekannter Benutzer.');
        return 1;
      }
      return save(users.filter((u) => u.name !== name), `Benutzer ${name} gelöscht.`);
    }
  }
  console.error(`Aufruf:
  node server/cli.ts hash-password
  node server/cli.ts local-login status|enable|disable
  node server/cli.ts user list
  node server/cli.ts user add <name> [viewer]
  node server/cli.ts user password <name>
  node server/cli.ts user remove <name>`);
  return 2;
}

process.exit(await main());
