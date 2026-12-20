// OpenAPI 3.1 description of the public API, served at /api/v1/openapi.json.
// Human-readable reference with examples: docs/api.md.

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown, description = 'OK') => ({ description, content: { 'application/json': { schema } } });
const obj = (properties: Record<string, unknown>, required?: string[]) => ({ type: 'object', properties, ...(required ? { required } : {}) });
const errors = {
  '401': json(ref('Error'), 'Kein oder ungültiger Token'),
  '403': json(ref('Error'), 'Keine Berechtigung (z. B. Lese-Token bei Änderungen)'),
  '429': json(ref('Error'), 'Zu viele Fehlversuche'),
};
const get = (summary: string, schema: unknown, extra: Record<string, unknown> = {}) => ({
  get: { summary, security: [{ bearer: [] }], responses: { '200': json(schema), ...errors }, ...extra },
});
const q = (name: string, description: string, schema: unknown = { type: 'string' }, required = false) => ({ name, in: 'query', description, required, schema });
const p = (name: string, description: string, schema: unknown = { type: 'string' }) => ({ name, in: 'path', required: true, description, schema });
const ts = { type: 'integer', description: 'Unix-Zeit in Sekunden' };
const anyObj = { type: 'object', additionalProperties: true };

export function openapi(): unknown {
  return {
    openapi: '3.1.0',
    info: {
      title: 'PBS Monitor API',
      version: '1',
      description:
        'Lesender Zugriff auf Jobs, Läufe, Gäste, Snapshots und Datastores aus Proxmox VE und Proxmox Backup Server. Anmeldung mit API-Token: `Authorization: Bearer bmt_…` (Einstellungen → API). Ausführlich: docs/api.md im Repository.',
    },
    servers: [{ url: '/' }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'API-Token aus Einstellungen → API' } },
      schemas: {
        Error: obj({ error: { type: 'string' } }, ['error']),
        Summary: obj({
          status: { type: 'string', enum: ['ok', 'warning', 'error'] },
          generatedAt: ts,
          sources: obj({ total: { type: 'integer' }, ok: { type: 'integer' }, down: { type: 'integer' } }),
          guests: obj({ total: { type: 'integer' }, ok: { type: 'integer' }, stale: { type: 'integer' }, none: { type: 'integer' }, unscheduled: { type: 'integer' }, unknown: { type: 'integer' } }),
          jobs: obj({ total: { type: 'integer' }, running: { type: 'integer' }, ok: { type: 'integer' }, warning: { type: 'integer' }, error: { type: 'integer' }, unknown: { type: 'integer' } }),
          running: { type: 'integer' },
          orphans: { type: 'integer' },
          lastBackup: ts,
          problems: { type: 'array', items: obj({ type: { type: 'string', enum: ['source', 'job', 'guest'] }, severity: { type: 'string', enum: ['warning', 'error'] }, text: { type: 'string' } }) },
        }),
        Source: obj({
          instance: { type: 'string' },
          source: { type: 'string', enum: ['pve', 'pbs'] },
          label: { type: 'string' },
          state: { type: 'string', enum: ['ok', 'stale', 'down', 'pending'] },
          lastOk: ts,
          error: { type: 'string' },
          failing: { type: 'array', items: { type: 'string' } },
          endpoint: { type: 'string' },
          version: { type: 'string' },
        }),
        Task: obj({
          instance: { type: 'string' },
          source: { type: 'string', enum: ['pve', 'pbs'] },
          node: { type: 'string' },
          upid: { type: 'string' },
          kind: { type: 'string', enum: ['backup', 'gc', 'prune', 'verify', 'sync'] },
          type: { type: 'string' },
          workerId: { type: 'string' },
          jobKey: { type: 'string' },
          start: ts,
          end: ts,
          state: { type: 'string', enum: ['running', 'ok', 'warning', 'error', 'unknown'] },
          statusText: { type: 'string' },
          guests: { type: 'array', items: obj({ vmid: { type: 'integer' }, state: { type: 'string' }, duration: { type: 'integer' }, message: { type: 'string' } }) },
        }),
        Job: obj({
          key: { type: 'string' },
          kind: { type: 'string' },
          source: { type: 'string' },
          instance: { type: 'string' },
          id: { type: 'string' },
          label: { type: 'string' },
          target: { type: 'string' },
          schedule: { type: 'string' },
          enabled: { type: 'boolean' },
          nextRun: ts,
          lastRun: anyObj,
          current: anyObj,
        }),
        Guest: obj({
          instance: { type: 'string' },
          vmid: { type: 'integer' },
          name: { type: 'string' },
          type: { type: 'string', enum: ['qemu', 'lxc'] },
          node: { type: 'string' },
          jobs: { type: 'array', items: { type: 'string' } },
          latest: ts,
          snapshotCount: { type: 'integer' },
          health: { type: 'string', enum: ['ok', 'stale', 'none', 'unscheduled', 'unknown'] },
          staleHours: { type: 'integer' },
          externalStorages: { type: 'array', items: { type: 'string' }, description: 'Nur bei Gästen, deren Jobs alle auf Storages ohne PBS sichern: Zustand und latest kommen dann aus dem letzten erfolgreichen vzdump-Lauf.' },
        }),
        Snapshot: anyObj,
        Datastore: obj({ pbs: { type: 'string' }, store: { type: 'string' }, total: { type: 'integer' }, used: { type: 'integer' }, avail: { type: 'integer' }, estimatedFull: ts }),
      },
    },
    paths: {
      '/api/v1/health': { get: { summary: 'Lebenszeichen, ohne Anmeldung', responses: { '200': json(obj({ ok: { type: 'boolean' } })) } } },
      '/api/v1/summary': get('Ampel, Zähler und Probleme (für Dashboards)', ref('Summary')),
      '/api/v1/status': get('Status wie in der Kopfzeile der Oberfläche: Quellen und Zähler', anyObj),
      '/api/v1/sources': get('Zustand aller PVE- und PBS-Instanzen', obj({ generatedAt: ts, sources: { type: 'array', items: ref('Source') } })),
      '/api/v1/jobs': get('Alle Jobs mit letztem und laufendem Lauf, laufende Tasks, Datastores', obj({ generatedAt: ts, jobs: { type: 'array', items: ref('Job') }, running: { type: 'array', items: ref('Task') }, datastores: { type: 'array', items: ref('Datastore') } })),
      '/api/v1/tasks': get('Historie der Tasks, neueste zuerst', obj({ generatedAt: ts, tasks: { type: 'array', items: ref('Task') }, total: { type: 'integer' }, oldest: ts }), {
        parameters: [
          q('kind', 'Arten, kommagetrennt: backup,gc,prune,verify,sync'),
          q('state', 'Zustände, kommagetrennt: running,ok,warning,error,unknown'),
          q('from', 'Start ab (Unix-Sekunden)', { type: 'integer' }),
          q('to', 'Start bis (Unix-Sekunden)', { type: 'integer' }),
          q('job', 'Job-Schlüssel'),
          q('instance', 'Instanz-ID'),
          q('q', 'Freitext (UPID, Node, VMID, Status)'),
          q('offset', 'Überspringen', { type: 'integer', default: 0 }),
          q('limit', 'Anzahl, höchstens 5000', { type: 'integer', default: 500 }),
        ],
      }),
      '/api/v1/log': get('Ende des Task-Logs', obj({ upid: { type: 'string' }, total: { type: 'integer' }, start: { type: 'integer' }, lines: { type: 'array', items: { type: 'string' } } }), {
        parameters: [q('source', 'pve oder pbs', { type: 'string', enum: ['pve', 'pbs'] }, true), q('instance', 'Instanz-ID', undefined, true), q('upid', 'UPID des Tasks', undefined, true), q('tail', 'Zeilen (10–5000)', { type: 'integer', default: 300 })],
      }),
      '/api/v1/guests': get('Alle Gäste mit Backup-Zustand', obj({ generatedAt: ts, guests: { type: 'array', items: ref('Guest') } })),
      '/api/v1/guests/{instance}/{vmid}/snapshots': get('Snapshots eines Gasts', obj({ generatedAt: ts, guest: ref('Guest'), snapshots: { type: 'array', items: ref('Snapshot') } }), {
        parameters: [p('instance', 'PVE-Instanz'), p('vmid', 'VMID', { type: 'integer' })],
      }),
      '/api/v1/groups/{type}/{id}/snapshots': get('Snapshots einer Backup-Gruppe', obj({ generatedAt: ts, snapshots: { type: 'array', items: ref('Snapshot') } }), {
        parameters: [p('type', 'vm, ct oder host'), p('id', 'VMID oder Name')],
      }),
      '/api/v1/orphans': get('Backup-Gruppen ohne Gast in PVE', obj({ generatedAt: ts, orphans: { type: 'array', items: anyObj } })),
      '/api/v1/datastores': get('Datastores mit Belegung', obj({ generatedAt: ts, datastores: { type: 'array', items: ref('Datastore') } })),
      '/api/v1/notes': get('Notiz eines Snapshots', obj({ notes: { type: 'string' } }), {
        parameters: [q('pbs', 'PBS-Instanz', undefined, true), q('store', 'Datastore', undefined, true), q('ns', 'Namespace'), q('type', 'vm, ct oder host', undefined, true), q('id', 'Gruppe', undefined, true), q('time', 'Zeit des Snapshots', { type: 'integer' }, true)],
      }),
      '/api/v1/metrics': {
        get: {
          summary: 'Prometheus-Metriken (auch unter /metrics)',
          security: [{ bearer: [] }],
          responses: { '200': { description: 'OK', content: { 'text/plain': { schema: { type: 'string' } } } }, ...errors },
        },
      },
      '/api/v1/refresh': {
        post: { summary: 'Sofort alles neu von PVE/PBS abrufen (Admin-Token)', security: [{ bearer: [] }], responses: { '202': json(obj({ started: { type: 'boolean' } }), 'Gestartet'), ...errors } },
      },
      '/api/v1/notifications/test': {
        post: {
          summary: 'Testnachricht über einen gespeicherten Kanal senden (Admin-Token)',
          security: [{ bearer: [] }],
          requestBody: { content: { 'application/json': { schema: obj({ id: { type: 'string', description: 'ID des Kanals' } }, ['id']) } } },
          responses: { '200': json(obj({ ok: { type: 'boolean' }, error: { type: 'string' } })), ...errors },
        },
      },
      '/api/v1/openapi.json': get('Diese Beschreibung', anyObj),
    },
  };
}
