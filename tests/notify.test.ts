import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyUpdate, loadNotify, NotifyConfigError } from '../server/notify/config.ts';
import { fill, render, webhookBody, type Message } from '../server/notify/deliver.ts';
import { Notifier } from '../server/notify/engine.ts';
import type { Config } from '../server/config.ts';
import type { Service } from '../server/service.ts';
import { SettingsStore } from '../server/settings.ts';
import type { Guest, SourceStatus, TaskRun } from '../shared/types.ts';

const store = () => new SettingsStore(mkdtempSync(join(tmpdir(), 'bm-notify-')));

describe('templates', () => {
  it('fills placeholders and drops lines whose placeholders are all empty', () => {
    expect(fill('Status: {{status}}\nGäste: {{guests}}\n{{link}}\nFest', { status: 'OK', guests: '' })).toBe('Status: OK\nFest');
    expect(fill('{{a}} und {{b}}', { a: 'x', b: '' })).toBe('x und');
  });

  it('escapes values for the own JSON template', () => {
    const m: Message = { event: 'failed', severity: 'error', vars: { job: 'a "b"\nc' } };
    const body = webhookBody('custom', '{"t":"{{title}}","j":"{{job}}"}', render({ title: 'T {{job}}', body: '' }, m), m) as Record<string, string>;
    expect(body.j).toBe('a "b"\nc');
    expect(() => webhookBody('custom', '{"t":{{title}}}', { title: 'x y', body: '' }, m)).toThrow(/gültiges JSON/);
  });

  it('builds the chat formats', () => {
    const m: Message = { event: 'stale', severity: 'error', vars: {} };
    const r = { title: 'Titel', body: 'Text', log: 'zeile' };
    expect(webhookBody('discord', undefined, r, m)).toMatchObject({ embeds: [{ title: 'Titel' }] });
    expect((webhookBody('slack', undefined, r, m) as { text: string }).text).toContain('*Titel*');
    expect(JSON.stringify(webhookBody('teams', undefined, r, m))).toContain('AdaptiveCard');
    expect(webhookBody('homeassistant', undefined, r, m)).toMatchObject({ event: 'stale', title: 'Titel', message: 'Text', log: 'zeile' });
  });
});

describe('channel settings', () => {
  it('stores secrets encrypted and keeps them when not sent again', () => {
    const s = store();
    const first = applyUpdate(s, loadNotify(s), {
      channels: [{ name: 'TG', type: 'telegram', enabled: true, events: ['failed'], includeLog: true, logLines: 20, config: { chatId: '-100123' }, secrets: { botToken: '123:abc_DEF' } }],
    });
    s.set({ notifications: first });
    expect(readFileSync(s.file, 'utf8')).not.toContain('123:abc_DEF');
    const id = first.channels[0]!.id;
    const second = applyUpdate(s, loadNotify(s), {
      channels: [{ id, name: 'TG neu', type: 'telegram', enabled: true, events: ['failed', 'stale'], includeLog: false, logLines: 20, config: { chatId: '-100123' }, secrets: {} }],
    });
    expect(s.decrypt(second.channels[0]!.secrets.botToken!)).toBe('123:abc_DEF');
    expect(second.channels[0]!.name).toBe('TG neu');
  });

  it('needs stored secrets again when the target changes', () => {
    const s = store();
    const base = { enabled: true, events: [], includeLog: false, logLines: 30 };
    const mail = { ...base, name: 'M', type: 'email' as const, config: { host: 'smtp.example.com', port: '587', security: 'starttls', user: 'u', from: 'a@example.com', to: 'b@example.com' } };
    const hook = { ...base, name: 'W', type: 'webhook' as const, config: { preset: 'custom' } };
    const n = applyUpdate(s, loadNotify(s), {
      channels: [
        { ...mail, secrets: { password: 'geheim' } },
        { ...hook, secrets: { url: 'https://hook.example.com/a', headers: 'Authorization: Bearer x' } },
      ],
    });
    const [m, w] = n.channels.map((c) => c.id);
    const change = (c: object) => () => applyUpdate(s, n, { channels: [c as never] });
    for (const c of [{ host: 'evil.example' }, { port: '2525' }, { security: 'none' }]) {
      expect(change({ ...mail, id: m, config: { ...mail.config, ...c }, secrets: {} })).toThrow(/Passwort erneut/);
    }
    expect(change({ ...mail, id: m, config: { ...mail.config, to: 'c@example.com' }, secrets: {} })).not.toThrow();
    expect(change({ ...mail, id: m, config: { ...mail.config, host: 'neu.example.com' }, secrets: { password: 'neu' } })).not.toThrow();
    expect(change({ ...hook, id: w, secrets: { url: 'https://evil.example/a' } })).toThrow(/Header erneut/);
    expect(change({ ...hook, id: w, secrets: { url: 'https://hook.example.com/b' } })).not.toThrow();
    expect(change({ ...hook, id: w, secrets: { url: 'https://neu.example.com/a', headers: '' } })).not.toThrow();
  });

  it('refuses incomplete or invalid channels', () => {
    const s = store();
    const base = { enabled: true, events: [], includeLog: false, logLines: 30, secrets: {} };
    expect(() => applyUpdate(s, loadNotify(s), { channels: [{ ...base, name: 'TG', type: 'telegram', config: { chatId: '1' } }] })).toThrow(NotifyConfigError);
    expect(() => applyUpdate(s, loadNotify(s), { channels: [{ ...base, name: 'M', type: 'email', config: { host: 'h', from: 'a@b', to: 'kaputt' } }] })).toThrow(/Empfänger/);
    expect(() => applyUpdate(s, loadNotify(s), { channels: [{ ...base, name: 'W', type: 'webhook', config: { preset: 'custom' }, secrets: { url: 'ftp://x' } }] })).toThrow(/http/);
    expect(() => applyUpdate(s, loadNotify(s), { summaryTime: '25:00' })).toThrow(/HH:MM/);
  });

  it('a template equal to the default is not stored', () => {
    const s = store();
    const n = applyUpdate(s, loadNotify(s), { templates: { stale: { title: 'Eigener Titel', body: 'x' } } });
    expect(n.templates.stale?.title).toBe('Eigener Titel');
    const back = applyUpdate(s, n, { templates: { stale: null } });
    expect(back.templates.stale).toBeUndefined();
  });
});

describe('event detection', () => {
  function world() {
    let now = 1_800_000_000;
    const tasks: TaskRun[] = [];
    const guests: Guest[] = [];
    const sources: SourceStatus[] = [{ instance: 'pve1', source: 'pve', label: 'PVE', state: 'ok' }];
    const service = {
      status: () => ({ sources, counts: { jobs: { running: 0, ok: 0, warning: 0, error: 0, unknown: 0 }, guests: { ok: 0, stale: 0, none: 0, unscheduled: 0, unknown: 0 } } }),
      model: () => ({ generatedAt: now, tasks, jobs: [], guests, running: [], orphans: [], datastores: [], snapshotsByGroup: new Map() }),
      taskLog: async () => ({ upid: '', total: 1, start: 0, lines: ['ERROR: kaputt'] }),
    } as unknown as Service;
    const config = { displayTimeZone: 'Europe/Berlin', auth: {} } as unknown as Config;
    const s = store();
    const n = new Notifier({ store: s, dataDir: s.dir, service: () => service, config: () => config, now: () => now });
    const task = (upid: string, state: TaskRun['state'], start: number): TaskRun => ({
      instance: 'pve1', source: 'pve', node: 'n1', upid, kind: 'backup', type: 'vzdump', workerId: '', jobKey: 'job1', user: 'root@pam', start, end: start + 60, state, statusText: state === 'ok' ? 'OK' : 'ERROR',
    });
    return { n, s, tasks, guests, sources, task, advance: (sec: number) => (now += sec), now: () => now };
  }
  const keys = (r: { key: string }[]) => r.map((x) => x.key);

  it('reports a failed run once and its recovery, never older runs', async () => {
    const w = world();
    w.tasks.push(w.task('UPID:old', 'error', w.now() - 3600));
    expect(keys(await w.n.tick())).toEqual([]);
    w.advance(600);
    w.tasks.unshift(w.task('UPID:new', 'error', w.now() - 120));
    expect(keys(await w.n.tick())).toEqual(['failed']);
    expect(keys(await w.n.tick())).toEqual([]);
    w.advance(600);
    w.tasks.unshift(w.task('UPID:ok', 'ok', w.now() - 120));
    expect(keys(await w.n.tick())).toEqual(['failed_resolved']);
  });

  it('reports stale guests and down sources once, with all-clear', async () => {
    const w = world();
    const g = { instance: 'pve1', vmid: 101, name: 'web', type: 'qemu', node: 'n1', status: 'running', template: false, jobs: ['job1'], snapshotCount: 1, locations: [], health: 'stale', staleHours: 26, issues: [], latest: w.now() - 100_000 } as Guest;
    w.guests.push(g);
    w.sources[0]!.state = 'down';
    expect(keys(await w.n.tick()).sort()).toEqual(['source', 'stale']);
    expect(keys(await w.n.tick())).toEqual([]);
    g.health = 'ok';
    w.sources[0]!.state = 'ok';
    expect(keys(await w.n.tick()).sort()).toEqual(['source_resolved', 'stale_resolved']);
  });

  it('waits for the first complete round of the collector', async () => {
    const w = world();
    w.sources[0]!.state = 'pending';
    w.tasks.push(w.task('UPID:x', 'error', w.now() + 10));
    expect(await w.n.tick()).toEqual([]);
  });
});
