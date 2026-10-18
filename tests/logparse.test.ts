import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseVzdumpCommand, parseVzdumpLog, pbsProgress, vzdumpProgress } from '../server/domain/logparse.ts';
import { kindOfWorker, taskState, worstState } from '../server/domain/status.ts';
import { parseUpid, unescapeSystemd } from '../server/domain/upid.ts';

const logs = join(import.meta.dirname, '..', 'mock', 'fixtures', 'logs');
const lines = (file: string) => (JSON.parse(readFileSync(join(logs, file), 'utf8')) as { t: string }[]).map((l) => l.t);

describe('vzdump command line', () => {
  it('parses an --all job with exclusions and a quoted notes template', () => {
    const cmd = parseVzdumpCommand(
      "INFO: starting new backup job: vzdump --storage PBS-local --all 1 --mode snapshot --fleecing 0 --exclude 101,113,114,200,105,106,110 --quiet 1 --notes-template 'daily - {{guestname}}' --notification-mode notification-system",
    );
    expect(cmd).toEqual({ storage: 'PBS-local', all: true, exclude: [101, 113, 114, 200, 105, 106, 110], vmids: [] });
  });

  it('parses a job with an explicit guest list', () => {
    const cmd = parseVzdumpCommand(
      "INFO: starting new backup job: vzdump 113 114 105 106 110 --notification-mode notification-system --fleecing 0 --mode snapshot --notes-template '{{guestname}}' --quiet 1 --storage PBS-offsite",
    );
    expect(cmd).toEqual({ storage: 'PBS-offsite', all: false, exclude: [], vmids: [113, 114, 105, 106, 110] });
  });

  it('supports --flag=value and pools', () => {
    expect(parseVzdumpCommand('INFO: starting new backup job: vzdump --pool=prod --storage=PBS-local --node pve')).toEqual({
      storage: 'PBS-local',
      all: false,
      exclude: [],
      vmids: [],
      pool: 'prod',
      node: 'pve',
    });
  });

  it('returns undefined for other lines', () => expect(parseVzdumpCommand('INFO: Starting Backup of VM 100 (lxc)')).toBeUndefined());
});

describe('vzdump log (real capture from pve1)', () => {
  it('local job: all guests finished, external guests listed', () => {
    const s = parseVzdumpLog(lines('vzdump-local.json'));
    expect(s.command?.storage).toBe('PBS-local');
    expect(s.external).toEqual([108, 109]);
    expect(s.finished).toBe(true);
    expect(s.guests.map((g) => g.vmid)).toEqual([100, 102, 103, 104, 107, 111, 112, 115]);
    expect(s.guests.every((g) => g.state === 'ok')).toBe(true);
    expect(s.guests[0]).toEqual({ vmid: 100, state: 'ok', duration: 23 });
  });

  it('offsite job', () => {
    const s = parseVzdumpLog(lines('vzdump-offsite.json'));
    expect(s.command?.vmids).toEqual([113, 114, 105, 106, 110]);
    expect(s.guests).toHaveLength(5);
    expect(s.current).toBeUndefined();
  });

  it('failed and running guests', () => {
    const s = parseVzdumpLog([
      'INFO: starting new backup job: vzdump --storage PBS-local --all 1',
      'INFO: Starting Backup of VM 100 (lxc)',
      "ERROR: Backup of VM 100 failed - command 'lxc-freeze -n 100' failed: exit code 1",
      'INFO: Starting Backup of VM 101 (qemu)',
      'WARN: guest agent not running',
      'INFO: Finished Backup of VM 101 (00:01:02)',
      'INFO: Starting Backup of VM 102 (qemu)',
      'INFO:  42% (1.3 GiB of 3.0 GiB) in 3s, read: 437.3 MiB/s, write: 377.3 MiB/s',
    ]);
    expect(s.guests).toEqual([
      { vmid: 100, state: 'error', message: "command 'lxc-freeze -n 100' failed: exit code 1" },
      { vmid: 101, state: 'warning', message: 'guest agent not running', duration: 62 },
      { vmid: 102, state: 'running' },
    ]);
    expect(s.current).toEqual({ vmid: 102, percent: 42 });
    expect(s.finished).toBe(false);
    const p = vzdumpProgress(s, 4)!;
    expect(p.fraction).toBeCloseTo((2 + 0.42) / 4);
    expect(p.label).toBe('Gast 3 von 4: 102 (42 %)');
  });
});

describe('PBS progress (real log samples)', () => {
  it('garbage collection, phase 1 and phase 2', () => {
    const all = lines('garbage_collection.json');
    const phase1 = all.slice(0, all.findIndex((l) => l.startsWith('marked 51%')) + 1);
    expect(pbsProgress('garbage_collection', phase1)).toEqual({ fraction: 0.255, label: 'Phase 1 von 2: Markieren, 51 %' });
    const phase2 = all.slice(0, all.findIndex((l) => l.startsWith('processed 20%')) + 1);
    expect(pbsProgress('garbage_collection', phase2)).toEqual({ fraction: 0.6, label: 'Phase 2 von 2: Aufräumen, 20 %' });
  });

  it('verify job', () => {
    const all = lines('verificationjob.json');
    const part = all.slice(0, all.findIndex((l) => l.includes('percentage done: 40.00%')) + 1);
    expect(pbsProgress('verificationjob', part)).toEqual({ fraction: 0.4, label: '40 %, 2 von 5 Gruppen' });
  });

  it('sync job with group prefix and snapshot detail', () => {
    expect(pbsProgress('syncjob', ['[ct/114]: percentage done: 50.00% (2/5 groups, 1/2 snapshots in group #3)'])).toEqual({
      fraction: 0.5,
      label: '50 %, 2 von 5 Gruppen',
    });
  });

  it('no progress information', () => expect(pbsProgress('prunejob', lines('prunejob.json'))).toBeUndefined());
});

describe('UPID', () => {
  it('PBS with escaped worker id', () => {
    expect(
      parseUpid('UPID:pbs:000002F8:000001DD:000000B3:6AD43630:syncjob:\\x2d\\x3ads\\x2doffsite\\x3ads\\x2dremote\\x3a\\x3async\\x2dremote:root@pam:'),
    ).toEqual({ node: 'pbs', start: 0x6ad43630, type: 'syncjob', workerId: '-:ds-offsite:ds-remote::sync-remote', user: 'root@pam' });
  });
  it('PVE', () => {
    expect(parseUpid('UPID:pve1:00067B49:2544BA6A:6AD40C01:vzdump::root@pam:')).toEqual({
      node: 'pve1',
      start: 0x6ad40c01,
      type: 'vzdump',
      workerId: '',
      user: 'root@pam',
    });
  });
  it('rejects garbage', () => expect(parseUpid('nope')).toBeUndefined());
  it('unescapes', () => expect(unescapeSystemd('ds\\x2dlocal\\x3averify')).toBe('ds-local:verify'));
});

describe('task state', () => {
  it.each([
    ['OK', 1, 'ok'],
    ['WARNINGS: 2', 1, 'warning'],
    ['job errors', 1, 'error'],
    ['unknown', 1, 'unknown'],
    [undefined, undefined, 'running'],
    ['OK', undefined, 'running'],
  ] as const)('%s / %s → %s', (status, end, expected) => expect(taskState(status, end)).toBe(expected));

  it('worst state', () => {
    expect(worstState(['ok', 'warning', 'ok'])).toBe('warning');
    expect(worstState(['ok', 'error', 'running'])).toBe('running');
    expect(worstState([])).toBe('unknown');
  });

  it('worker kinds', () => {
    expect(kindOfWorker('pbs', 'garbage_collection')).toBe('gc');
    expect(kindOfWorker('pbs', 'verify_snapshot')).toBe('verify');
    expect(kindOfWorker('pbs', 'backup')).toBeUndefined();
    expect(kindOfWorker('pve', 'vzdump')).toBe('backup');
    expect(kindOfWorker('pve', 'qmstart')).toBeUndefined();
  });
});
