// Command line tools, also inside the container:
//   docker exec -it backup-monitor node server/cli.ts <command>
//
//   hash-password              ask for a password, print the hash for AUTH_LOCAL_PASSWORD_HASH
//   local-login status         show whether the local login is switched on
//   local-login enable         switch the local login on again (e.g. after an OIDC outage)
//   local-login disable        switch it off (only effective with OIDC configured)

import { stdin, stdout } from 'node:process';
import { hashPassword } from './auth/password.ts';
import { SettingsStore } from './settings.ts';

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
  console.error(`Aufruf:
  node server/cli.ts hash-password
  node server/cli.ts local-login status|enable|disable`);
  return 2;
}

process.exit(await main());
