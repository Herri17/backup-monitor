// Slow endpoints (undici timers have ~1 s resolution, hence the second-range values): per-request timeout and the data age reported for failing parts.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PbsApi } from '../server/clients/types.ts';
import { Collector } from '../server/collect/collector.ts';
import { emptyPbs } from '../server/collect/raw.ts';
import { loadConfig } from '../server/config.ts';
import { ApiClient } from '../server/http/client.ts';

describe('per-request timeout', () => {
  let server: Server;
  let url: string;
  beforeAll(async () => {
    server = createServer((_req, res) => {
      setTimeout(() => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: [1, 2, 3] }));
      }, 2500);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const client = () => new ApiClient({ name: 't', endpoints: [{ url }], authHeader: 'x', timeoutMs: 1000, maxParallel: 2 });

  it('fails with the default timeout', async () => {
    await expect(client().get('/slow')).rejects.toThrow('antwortet nicht innerhalb von 1 s');
  }, 10_000);

  it('succeeds with a longer timeout for this request', async () => {
    expect((await client().get<number[]>('/slow', undefined, { timeoutMs: 5000 })).data).toEqual([1, 2, 3]);
  }, 10_000);
});

describe('status of a partly failing PBS', () => {
  it('names the failing part and keeps the age of its last good data', async () => {
    let now = 1_000_000;
    let nasDown = false;
    const api = {
      endpoint: 'https://pbs:8007',
      version: async () => ({ version: '4.2.8' }),
      datastores: async () => [{ store: 'ds-local' }, { store: 'ds-remote' }],
      namespaces: async () => [''],
      usage: async () => [],
      remotes: async () => [],
      snapshots: async (store: string) => {
        if (store === 'ds-remote' && nasDown) throw new Error('https://pbs:8007 antwortet nicht innerhalb von 120 s');
        return [];
      },
    } as unknown as PbsApi;
    const config = loadConfig({ MOCK: '1' });
    const collector = new Collector(config, [], [{ raw: emptyPbs('main', 'pbs', 'pbs'), api }], () => now);

    await collector.run('config');
    await collector.run('snapshots'); // both datastores fine at t0
    const t0 = now;
    nasDown = true;
    for (let i = 0; i < 3; i++) {
      now += 600;
      await collector.run('snapshots');
    }
    const st = collector.status()[0]!;
    expect(st.state).toBe('stale');
    expect(st.failing).toEqual(['Snapshots ds-remote']);
    expect(st.error).toBe('Snapshots ds-remote: https://pbs:8007 antwortet nicht innerhalb von 120 s');
    // the data age stays at the last good snapshot list, it does not move with other successes
    expect(st.dataAsOf).toBe(t0);
    expect(st.lastOk).toBe(now);

    nasDown = false;
    now += 600;
    await collector.run('snapshots');
    const ok = collector.status()[0]!;
    expect(ok.state).toBe('ok');
    expect(ok.failing).toBeUndefined();
    collector.stop();
  });
});
