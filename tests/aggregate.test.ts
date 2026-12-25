// Aggregation on the real captured structures (via the mock sources) and on
// small hand-built cases.

import { beforeAll, describe, expect, it } from 'vitest';
import type { PbsTask, PveBackupJob, PveTask } from '../server/clients/types.ts';
import { Collector } from '../server/collect/collector.ts';
import { emptyPbs, emptyPve } from '../server/collect/raw.ts';
import { loadConfig } from '../server/config.ts';
import { aggregate, groupFilterMatches, matchVzdumpJob, type Model } from '../server/domain/aggregate.ts';
import { parseVzdumpLog } from '../server/domain/logparse.ts';
import { createMockSources } from '../server/mock/mock.ts';

const TZ = 'Europe/Berlin';
const NOW = 1792339200 + 3600; // 2026-10-18 19:00 CEST, one hour after the capture
const opts = { now: NOW, scheduleTimeZone: TZ, staleHours: 26, staleOverrides: new Map<number, number>() };

describe('aggregation of the captured homelab data', () => {
  let model: Model;
  beforeAll(async () => {
    const config = loadConfig({ MOCK: '1', HISTORY_DAYS: '60' });
    const clock = () => NOW;
    const { pve, pbs } = createMockSources(clock);
    const collector = new Collector(config, pve, pbs, clock);
    await collector.run('config');
    await collector.run('tasks');
    // the backlog parses 6 logs per cycle; run until all are in
    for (let i = 0; i < 12; i++) await collector.run('tasks');
    await collector.run('snapshots');
    await collector.run('fast');
    collector.stop();
    model = aggregate(
      pve.map((p) => p.raw),
      pbs.map((p) => p.raw),
      opts,
    );
  }, 60_000);

  it('builds all jobs of PVE and PBS', () => {
    const byKind = Object.groupBy(model.jobs, (j) => j.kind);
    expect(byKind.backup?.map((j) => j.label).sort()).toEqual(['Tägliches Backup - Local only', 'Tägliches Backup - Offsite']);
    expect(byKind.gc).toHaveLength(3);
    expect(byKind.prune).toHaveLength(3);
    expect(byKind.verify).toHaveLength(4);
    expect(byKind.sync).toHaveLength(1);
  });

  it('a cluster backup job run consists of one task per node', () => {
    const local = model.jobs.find((j) => j.label === 'Tägliches Backup - Local only')!;
    expect(local.lastRun?.tasks.map((t) => t.node).sort()).toEqual(['pve', 'pve1']);
    expect(local.lastRun?.state).toBe('error');
    expect(local.nextRunSource).toBe('api');
    const failed = local.lastRun!.tasks.flatMap((t) => t.guests ?? []).find((g) => g.state === 'error');
    expect(failed?.vmid).toBe(107);
  });

  it('assigns every scheduled vzdump task to its job, manual backups to none', () => {
    const vzdump = model.tasks.filter((t) => t.kind === 'backup');
    expect(vzdump.length).toBeGreaterThan(40);
    const wall = (t: number) => new Date(t * 1000).toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const scheduled = vzdump.filter((t) => ['01:30', '02:00'].includes(wall(t.start)));
    expect(scheduled.filter((t) => !t.jobKey)).toEqual([]);
    // the captured history contains manual backups, e.g. CT 100 on 2026-10-11 10:06
    const manual = vzdump.filter((t) => !t.jobKey);
    expect(manual.length).toBeGreaterThan(0);
    expect(manual.every((t) => !['01:30', '02:00'].includes(wall(t.start)))).toBe(true);
  });

  it('PBS jobs map their tasks, including prune jobs that only carry the datastore', () => {
    for (const j of model.jobs.filter((j) => j.source === 'pbs' && j.id !== 'verify-remote')) {
      expect(j.lastRun, j.key).toBeDefined();
      expect(j.lastRun!.tasks[0]!.upid, j.key).toMatch(/^UPID:/);
    }
    expect(model.jobs.find((j) => j.id === 'verify-remote')?.lastRun).toBeUndefined();
    expect(model.jobs.find((j) => j.id === 'verify-offsite-neu')?.lastRun?.state).toBe('warning');
  });

  it('shows the running sync with progress', () => {
    const sync = model.jobs.find((j) => j.kind === 'sync')!;
    expect(sync.target).toBe('ds-offsite → ds-remote');
    expect(sync.current?.state).toBe('running');
    expect(sync.current?.progress?.fraction).toBeGreaterThan(0);
    expect(model.running.map((t) => t.type)).toEqual(['syncjob']);
  });

  it('guest health', () => {
    const health = Object.fromEntries(model.guests.map((g) => [g.vmid, g.health]));
    expect(health[101]).toBe('unscheduled'); // Home Assistant: own backup
    expect(health[200]).toBe('unscheduled'); // PBS itself
    expect(health[112]).toBe('stale');
    expect(health[113]).toBe('ok');
    const ct107 = model.guests.find((g) => g.vmid === 107)!;
    expect(ct107.issues.join(' ')).toContain('fehlgeschlagen');
  });

  it('locations and copies via sync', () => {
    const ct113 = model.guests.find((g) => g.vmid === 113)!;
    expect(ct113.locations.map((l) => l.datastore).sort()).toEqual(['ds-local', 'ds-offsite', 'ds-remote']);
    const offsite = model.snapshotsByGroup.get('ct/113')!.filter((s) => s.location.datastore === 'ds-offsite');
    expect(offsite.every((s) => s.syncedBy.includes('sync-remote'))).toBe(true);
    expect(offsite.some((s) => s.copies.some((c) => c.datastore === 'ds-remote'))).toBe(true);
    const local = model.snapshotsByGroup.get('ct/100')!;
    expect(local.every((s) => s.syncedBy.length === 0)).toBe(true);
    expect(local.every((s) => s.encrypted)).toBe(true);
  });

  it('orphans: groups whose VMID no longer exists', () => {
    expect(model.orphans.map((o) => `${o.type}/${o.id}`)).toEqual(['vm/190']);
    expect(model.orphans[0]!.count).toBe(3);
  });

  it('datastore usage ignores estimated-full dates in the past', () => {
    const local = model.datastores.find((d) => d.store === 'ds-local')!;
    expect(local.estimatedFull).toBeUndefined();
    expect(local.used).toBeGreaterThan(0);
  });
});

describe('edge cases', () => {
  const job = (id: string, p: Partial<PveBackupJob>): PveBackupJob => ({ id, type: 'vzdump', enabled: 1, ...p });
  const task = (p: Partial<PveTask>): PveTask => ({
    upid: `UPID:pve:0:0:${Math.random()}:vzdump::root@pam:`,
    node: 'pve',
    type: 'vzdump',
    user: 'root@pam',
    starttime: Date.UTC(2026, 9, 18, 0, 0, 1) / 1000, // 02:00:01 CEST
    endtime: Date.UTC(2026, 9, 18, 0, 5) / 1000,
    status: 'OK',
    ...p,
  });

  it('matches by log command, then by schedule time', () => {
    const jobs = [job('a', { schedule: '02:00', storage: 'S1', all: 1 }), job('b', { schedule: '02:00', storage: 'S2', vmid: '100' })];
    const summary = parseVzdumpLog(['INFO: starting new backup job: vzdump 100 --storage S2']);
    expect(matchVzdumpJob(task({}), summary, jobs, TZ)?.id).toBe('b');
    // without log two jobs at the same time are ambiguous
    expect(matchVzdumpJob(task({}), undefined, jobs, TZ)).toBeUndefined();
    // a single job at that time is enough
    expect(matchVzdumpJob(task({}), undefined, [jobs[0]!], TZ)?.id).toBe('a');
    // manual backup of one guest
    expect(matchVzdumpJob(task({ id: '100' }), undefined, jobs, TZ)).toBeUndefined();
  });

  it('guests in no job and jobs with a node restriction', () => {
    const pve = emptyPve('c', 'c');
    pve.guests = [
      { vmid: 100, type: 'lxc', node: 'pve', status: 'running', name: 'a' },
      { vmid: 101, type: 'qemu', node: 'pve1', status: 'running', name: 'b' },
    ];
    pve.jobs = [job('n', { schedule: '02:00', storage: 'S', all: 1, node: 'pve' })];
    pve.storages = [{ storage: 'S', type: 'dir' }];
    pve.tasks.set('t', task({ upid: 't' }));
    const m = aggregate([pve], [], opts);
    // storage without PBS: judged by the successful run (see below)
    expect(m.guests.map((g) => [g.vmid, g.health])).toEqual([
      [100, 'ok'],
      [101, 'unscheduled'],
    ]);
    expect(m.guests[0]!.externalStorages).toEqual(['S']);
    // no PBS configured → no orphans, no crash
    expect(m.orphans).toEqual([]);
  });

  describe('backup target without PBS (vzdump to NFS)', () => {
    const DAY = 86400;
    const setup = (tasks: PveTask[], extra: Partial<PveBackupJob> = {}) => {
      const pve = emptyPve('c', 'c');
      pve.guests = [{ vmid: 150, type: 'qemu', node: 'pve', status: 'running', name: 'pbs' }];
      pve.jobs = [job('w', { schedule: 'sun 04:00', storage: 'nfs', vmid: '150', ...extra })];
      pve.storages = [{ storage: 'nfs', type: 'nfs' }];
      pve.nodes = [{ node: 'pve', status: 'online' }];
      pve.taskNodes.add('pve');
      for (const t of tasks) {
        pve.tasks.set(t.upid, t);
        pve.summaries.set(t.upid, parseVzdumpLog(['INFO: starting new backup job: vzdump 150 --storage nfs --mode snapshot', ...(t.status === 'OK' ? ['INFO: Starting Backup of VM 150 (qemu)', 'INFO: Finished Backup of VM 150 (00:03:00)'] : ['INFO: Starting Backup of VM 150 (qemu)', 'ERROR: Backup of VM 150 failed - nfs not online'])]));
      }
      return pve;
    };
    const run = (ago: number, status = 'OK', node = 'pve') =>
      task({ upid: `UPID:${node}:${ago}:${status}`, node, starttime: NOW - ago, endtime: NOW - ago + 180, status, id: '' });

    it('counts the last successful run as the backup', () => {
      const m = aggregate([setup([run(2 * DAY), run(9 * DAY)])], [], { ...opts, staleOverrides: new Map([[150, 192]]) });
      const g = m.guests[0]!;
      expect(g.health).toBe('ok');
      expect(g.latest).toBe(NOW - 2 * DAY);
      expect(g.externalStorages).toEqual(['nfs']);
      expect(g.issues).toEqual([]);
    });

    it('becomes stale after the threshold, as with PBS', () => {
      const m = aggregate([setup([run(2 * DAY)])], [], opts);
      expect(m.guests[0]!.health).toBe('stale');
    });

    it('a failed run is no backup', () => {
      const m = aggregate([setup([run(DAY, 'job errors')])], [], opts);
      const g = m.guests[0]!;
      expect(g.health).toBe('none');
      expect(g.issues.join(' ')).toContain('Kein erfolgreicher Lauf');
    });

    it('an OK task without log only counts on the guest\'s node', () => {
      const pve = setup([]);
      const sun0400 = NOW - 15 * 3600 + 1; // matched to the job by its schedule
      pve.tasks.set('a', task({ upid: 'a', node: 'pve1', starttime: sun0400, endtime: sun0400 + 100 }));
      expect(aggregate([pve], [], opts).guests[0]!.health).toBe('unknown'); // the log decides
      pve.tasks.set('b', task({ upid: 'b', node: 'pve', starttime: sun0400, endtime: sun0400 + 100 }));
      expect(aggregate([pve], [], opts).guests[0]!.health).toBe('ok');
    });

    it('is unknown, not missing, until the logs that may hold the backup are read', () => {
      const pve = setup([run(20 * DAY)]);
      const health = () => aggregate([pve], [], { ...opts, staleOverrides: new Map([[150, 192]]) }).guests[0]!;
      expect(health().health).toBe('stale');
      // run started by hand: only its log tells the job
      const manual = task({ upid: 'm', node: 'pve', starttime: NOW - 5 * DAY, endtime: NOW - 5 * DAY + 60, id: '150' });
      pve.tasks.set('m', manual);
      expect(health()).toMatchObject({ health: 'unknown', issues: ['Task-Logs werden noch gelesen (Ziel ohne PBS)'] });
      pve.summaries.set('m', parseVzdumpLog(['INFO: starting new backup job: vzdump 150 --storage nfs --mode snapshot', 'INFO: Starting Backup of VM 150 (qemu)', 'INFO: Finished Backup of VM 150 (00:01:00)']));
      expect(health()).toMatchObject({ health: 'ok', latest: NOW - 5 * DAY });
    });

    it('unread logs of other guests or older runs change nothing', () => {
      const pve = setup([run(20 * DAY)]);
      pve.tasks.set('x', task({ upid: 'x', node: 'pve', starttime: NOW - DAY, endtime: NOW - DAY + 60, id: '151' }));
      pve.tasks.set('y', task({ upid: 'y', node: 'pve', starttime: NOW - 30 * DAY, endtime: NOW - 30 * DAY + 60, id: '150' }));
      expect(aggregate([pve], [], opts).guests[0]!.health).toBe('stale');
    });

    it('is unknown while a task list is missing, an offline node does not count', () => {
      const pve = setup([]);
      pve.nodes!.push({ node: 'pve1', status: 'offline' });
      expect(aggregate([pve], [], opts).guests[0]!.health).toBe('none');
      pve.nodes![1]!.status = 'online';
      expect(aggregate([pve], [], opts).guests[0]!.health).toBe('unknown');
      delete pve.nodes;
      expect(aggregate([pve], [], opts).guests[0]!.health).toBe('unknown');
    });

    it('stays independent of an unreachable PBS', () => {
      const pbs = emptyPbs('p', 'p', '10.0.0.1'); // no datastores yet
      const m = aggregate([setup([run(3600)])], [pbs], opts);
      expect(m.guests[0]!.health).toBe('ok');
    });

    it('guests with a PBS job as well are judged by snapshots', () => {
      const pve = setup([run(3600)]);
      pve.jobs!.push(job('p', { schedule: '02:00', storage: 'pbs1', vmid: '150' }));
      pve.storages!.push({ storage: 'pbs1', type: 'pbs', datastore: 'ds', server: '10.0.0.1' });
      const g = aggregate([pve], [], opts).guests[0]!;
      expect(g.externalStorages).toBeUndefined();
      expect(g.health).toBe('none');
    });
  });

  it('no orphans while the PVE guest list is missing', () => {
    const pve = emptyPve('c', 'c'); // guests undefined: PVE not reachable yet
    const pbs = emptyPbs('p', 'p', '10.0.0.1');
    pbs.snapshots.set('ds', [{ ns: '', snapshots: [{ 'backup-type': 'vm', 'backup-id': '999', 'backup-time': 1 }] }]);
    expect(aggregate([pve], [pbs], opts).orphans).toEqual([]);
  });

  it('staleness threshold per guest, 0 disables it', () => {
    const pve = emptyPve('c', 'c');
    pve.guests = [
      { vmid: 100, type: 'lxc', node: 'pve', status: 'running' },
      { vmid: 101, type: 'lxc', node: 'pve', status: 'running' },
    ];
    pve.jobs = [job('j', { schedule: '02:00', storage: 'S', all: 1 })];
    const pbs = emptyPbs('p', 'p', '10.0.0.1');
    pbs.datastores = [{ store: 'ds' }];
    const old = NOW - 3 * 86400;
    pbs.snapshots.set('ds', [
      {
        ns: '',
        snapshots: [
          { 'backup-type': 'ct', 'backup-id': '100', 'backup-time': old },
          { 'backup-type': 'ct', 'backup-id': '101', 'backup-time': old },
        ],
      },
    ]);
    const m = aggregate([pve], [pbs], { ...opts, staleOverrides: new Map([[101, 0]]) });
    expect(m.guests.map((g) => g.health)).toEqual(['stale', 'ok']);
  });

  it('prune tasks with several prune jobs on one store are only matched by UPID', () => {
    const pbs = emptyPbs('p', 'p', '10.0.0.1');
    const t = (upid: string, start: number): PbsTask => ({
      upid,
      node: 'localhost',
      worker_type: 'prunejob',
      worker_id: 'ds',
      user: 'root@pam',
      starttime: start,
      endtime: start + 5,
      status: 'OK',
    });
    pbs.tasks.set('u1', t('u1', 100));
    pbs.tasks.set('u2', t('u2', 5000));
    pbs.prune = [
      { id: 'a', store: 'ds', schedule: 'daily', 'last-run-upid': 'u1' },
      { id: 'b', store: 'ds', schedule: 'daily', 'last-run-upid': 'u2' },
    ];
    const m = aggregate([], [pbs], opts);
    expect(m.jobs.find((j) => j.id === 'a')?.lastRun?.tasks[0]?.upid).toBe('u1');
    expect(m.jobs.find((j) => j.id === 'b')?.lastRun?.tasks[0]?.upid).toBe('u2');
    expect(m.jobs.find((j) => j.id === 'a')?.nextRunSource).toBe('computed');
  });

  it('group filters', () => {
    expect(groupFilterMatches(undefined, 'ct', '100')).toBe(true);
    expect(groupFilterMatches(['type:ct'], 'ct', '100')).toBe(true);
    expect(groupFilterMatches(['type:vm'], 'ct', '100')).toBe(false);
    expect(groupFilterMatches(['group:ct/113', 'group:ct/114'], 'ct', '114')).toBe(true);
    expect(groupFilterMatches(['regex:^ct/1[01]'], 'ct', '105')).toBe(true);
    expect(groupFilterMatches(['type:ct', 'exclude:group:ct/105'], 'ct', '105')).toBe(false);
    expect(groupFilterMatches(['exclude:type:vm'], 'ct', '105')).toBe(true);
  });
});

describe('PBS not reachable', () => {
  it('does not report "no backup" while snapshot lists are missing', () => {
    const pve = emptyPve('c', 'c');
    pve.guests = [{ vmid: 100, type: 'lxc', node: 'pve', status: 'running' }];
    pve.jobs = [{ id: 'j', type: 'vzdump', enabled: 1, schedule: '02:00', storage: 'S', all: 1 }];
    const pbs = emptyPbs('p', 'p', '10.0.0.1'); // datastores undefined: never answered
    const m = aggregate([pve], [pbs], opts);
    expect(m.guests[0]!.health).toBe('unknown');
    expect(m.guests[0]!.issues[0]).toContain('nicht erreichbar');
  });
});
