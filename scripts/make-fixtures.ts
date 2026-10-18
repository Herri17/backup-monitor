// Build mock fixtures from raw API dumps (read-only captures of the live
// systems, see README "Mock-Daten"). Fingerprints are replaced, nothing
// secret is contained in these endpoints anyway.
//
// Usage: node scripts/make-fixtures.ts <raw-dir>

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const raw = process.argv[2];
if (!raw) {
  console.error('Aufruf: node scripts/make-fixtures.ts <raw-dir>');
  process.exit(1);
}
const out = join(import.meta.dirname, '..', 'mock', 'fixtures');
mkdirSync(join(out, 'logs'), { recursive: true });

const read = (f: string): unknown => JSON.parse(readFileSync(join(raw, f), 'utf8'));
const DUMMY_FP = Array(32).fill('00').join(':');

type Obj = Record<string, unknown>;
const strip = (o: Obj, keys: string[]): Obj => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

const pve = {
  capturedAt: Number(process.env.CAPTURED_AT ?? 1792339200),
  version: { version: '9.2.18', release: '9.2' },
  nodes: (read('pve-nodes.json') as Obj[]).map((n) => ({ node: n.node, status: n.status })),
  resources: (read('pve-resources.json') as Obj[]).map((r) => ({
    vmid: r.vmid,
    name: r.name,
    type: r.type,
    node: r.node,
    status: r.status,
    template: r.template,
    ...(r.tags ? { tags: r.tags } : {}),
  })),
  backupJobs: read('pve-backup.json'),
  storages: (read('pve-storage.json') as Obj[]).map((s) => {
    const clean = strip(s, ['encryption-key', 'digest', 'username', 'path', 'export', 'thinpool', 'vgname']);
    if (clean.fingerprint) clean.fingerprint = DUMMY_FP;
    return clean;
  }),
  tasks: [...(read('pve-tasks-pve.json') as Obj[]), ...(read('pve-tasks-pve1.json') as Obj[])],
};

const stores = ['ds-local', 'ds-offsite', 'ds-remote'];
const pbs = {
  version: read('pbs-version.json'),
  datastores: read('pbs_admin_datastore.json'),
  usage: (read('pbs_status_datastore-usage.json') as Obj[]).map((u) => strip(u, ['history', 'gc-status'])),
  namespaces: Object.fromEntries(stores.map((s) => [s, (read(`pbs-ns-${s}.json`) as { ns: string }[]).map((n) => n.ns)])),
  snapshots: Object.fromEntries(
    stores.map((s) => [
      s,
      (read(`pbs-snaps-${s}.json`) as Obj[]).map((x) => ({
        ...strip(x, ['fingerprint']),
        files: (x.files as Obj[]).map((f) => ({ filename: f.filename, 'crypt-mode': f['crypt-mode'], size: f.size })),
      })),
    ]),
  ),
  gc: read('pbs_admin_gc.json'),
  prune: read('pbs_admin_prune.json'),
  verify: read('pbs_admin_verify.json'),
  sync: read('pbs_admin_sync.json'),
  remotes: read('pbs_config_remote.json'),
  tasks: (read('pbs-tasks.json') as Obj[]).filter((t) => !['aptupdate', 'logrotate'].includes(String(t.worker_type))),
};

writeFileSync(join(out, 'pve.json'), JSON.stringify(pve, null, 1) + '\n');
writeFileSync(join(out, 'pbs.json'), JSON.stringify(pbs, null, 1) + '\n');

const asLines = (text: string) =>
  text
    .split('\n')
    .filter((l, i, a) => i < a.length - 1 || l !== '')
    .map((t, i) => ({ n: i + 1, t }));
for (const type of ['garbage_collection', 'verificationjob', 'syncjob', 'prunejob']) {
  writeFileSync(join(out, 'logs', `${type}.json`), JSON.stringify(asLines(readFileSync(join(raw, `pbs-log-${type}.txt`), 'utf8'))) + '\n');
}
const scrub = (lines: { n: number; t: string }[]) =>
  lines.map((l) => ({ n: l.n, t: l.t.replace(/(fingerprint:?\s*)[0-9a-f]{2}(:[0-9a-f]{2})+/gi, '$100:00:00:00:00:00:00:00') }));
writeFileSync(join(out, 'logs', 'vzdump-local.json'), JSON.stringify(scrub(read('pve-log-local.json') as { n: number; t: string }[])) + '\n');
writeFileSync(join(out, 'logs', 'vzdump-offsite.json'), JSON.stringify(scrub(read('pve-log-offsite.json') as { n: number; t: string }[])) + '\n');
console.log(`Fixtures geschrieben nach ${out}`);
