<script lang="ts">
  import { JOB_KINDS, type JobKind, type RunState, type TasksResponse, type TaskRun } from '../../../shared/types.ts';
  import Icon from '../components/Icon.svelte';
  import { openLog } from '../components/LogDialog.svelte';
  import Progress from '../components/Progress.svelte';
  import StatusBadge from '../components/StatusBadge.svelte';
  import When from '../components/When.svelte';
  import { getJson } from '../lib/api.ts';
  import { date, duration } from '../lib/format.ts';
  import { KIND_LABEL, STATE_LABEL } from '../lib/labels.ts';
  import { clock, jobs, route } from '../lib/state.svelte.ts';

  const RANGES = [
    { id: '1', label: '24 Stunden', seconds: 86400 },
    { id: '7', label: '7 Tage', seconds: 7 * 86400 },
    { id: '30', label: '30 Tage', seconds: 30 * 86400 },
    { id: 'all', label: 'Alles', seconds: 0 },
  ];
  const STATES: RunState[] = ['running', 'ok', 'warning', 'error', 'unknown'];
  const PAGE = 200;

  // filters live in the URL so they can be bookmarked and linked
  const p = $derived(route.params);
  const kinds = $derived((p.get('kind') ?? '').split(',').filter((k): k is JobKind => (JOB_KINDS as string[]).includes(k)));
  const states = $derived((p.get('state') ?? '').split(',').filter((s): s is RunState => (STATES as string[]).includes(s)));
  const range = $derived(RANGES.find((r) => r.id === p.get('range')) ?? RANGES[1]!);
  const job = $derived(p.get('job') ?? '');
  const q = $derived(p.get('q') ?? '');

  let result = $state<TasksResponse | undefined>();
  let error = $state<string | undefined>();
  let limit = $state(PAGE);
  let search = $state('');

  $effect(() => {
    search = q;
  });

  function setParam(key: string, value: string | undefined): void {
    const next = new URLSearchParams(route.params);
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    location.hash = `#/history${qs ? '?' + qs : ''}`;
    limit = PAGE;
  }
  function toggle<T extends string>(key: string, list: T[], value: T): void {
    const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    setParam(key, next.join(','));
  }

  let debounce: ReturnType<typeof setTimeout> | undefined;
  function onSearch(): void {
    clearTimeout(debounce);
    debounce = setTimeout(() => setParam('q', search.trim()), 300);
  }

  async function load(): Promise<void> {
    try {
      result = await getJson<TasksResponse>('/api/tasks', {
        kind: kinds.join(','),
        state: states.join(','),
        from: range.seconds ? clock.now - range.seconds : undefined,
        job,
        q,
        limit,
      });
      error = undefined;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  $effect(() => {
    // re-run on filter changes; refresh every 30 s
    void [kinds, states, range, job, q, limit];
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => clearInterval(id);
  });

  const jobByKey = $derived(new Map((jobs.data?.jobs ?? []).map((j) => [j.key, j])));
  const jobOptions = $derived([...(jobs.data?.jobs ?? [])].sort((a, b) => a.label.localeCompare(b.label, 'de')));

  function objectLabel(t: TaskRun): string {
    const j = t.jobKey ? jobByKey.get(t.jobKey) : undefined;
    if (j) return j.label;
    if (t.kind === 'backup') return t.workerId ? `Manuell: ${t.workerId}` : 'Manuell';
    return `Manuell: ${t.workerId || t.type}`;
  }
  function title(t: TaskRun): string {
    return `${KIND_LABEL[t.kind]}: ${objectLabel(t)}`;
  }
  function guestSummary(t: TaskRun): string | undefined {
    if (!t.guests?.length) return undefined;
    const failed = t.guests.filter((g) => g.state === 'error').length;
    return `${t.guests.length} Gäste${failed ? `, ${failed} fehlgeschlagen` : ''}`;
  }
</script>

<div class="head">
  <h1>Historie</h1>
  {#if result?.oldest}<p class="small muted">Die Task-Archive reichen bis {date(result.oldest)} zurück.</p>{/if}
</div>

<form class="filters card" onsubmit={(e) => e.preventDefault()} aria-label="Filter">
  <div class="row">
    <label class="field">
      <span class="small muted">Zeitraum</span>
      <select value={range.id} onchange={(e) => setParam('range', e.currentTarget.value)}>
        {#each RANGES as r (r.id)}<option value={r.id}>{r.label}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span class="small muted">Job</span>
      <select value={job} onchange={(e) => setParam('job', e.currentTarget.value)}>
        <option value="">Alle Jobs</option>
        {#each jobOptions as j (j.key)}<option value={j.key}>{KIND_LABEL[j.kind]}: {j.label}</option>{/each}
      </select>
    </label>
    <label class="field grow">
      <span class="small muted">Suche</span>
      <input type="search" placeholder="VMID, Datastore, Fehlertext …" bind:value={search} oninput={onSearch} />
    </label>
  </div>
  <div class="row">
    <fieldset>
      <legend class="small muted">Art</legend>
      {#each JOB_KINDS as k (k)}
        <button type="button" class="toggle" aria-pressed={kinds.includes(k)} onclick={() => toggle('kind', kinds, k)}>{KIND_LABEL[k]}</button>
      {/each}
    </fieldset>
    <fieldset>
      <legend class="small muted">Status</legend>
      {#each STATES as s (s)}
        <button type="button" class="toggle st-{s}" aria-pressed={states.includes(s)} onclick={() => toggle('state', states, s)}>
          <Icon name={s} size={13} />
          {STATE_LABEL[s]}
        </button>
      {/each}
    </fieldset>
  </div>
</form>

{#if error}
  <p class="err">{error}</p>
{:else if !result}
  <p class="muted">Wird geladen …</p>
{:else if result.tasks.length === 0}
  <p class="muted">Keine Tasks für diese Auswahl.</p>
{:else}
  <p class="small muted count">{result.total} Tasks</p>
  <div class="card table-card">
    <table class="data stack">
      <caption class="sr-only">Task-Historie</caption>
      <thead>
        <tr>
          <th>Status</th>
          <th>Art</th>
          <th>Job / Objekt</th>
          <th>Ort</th>
          <th>Start</th>
          <th>Dauer</th>
          <th><span class="sr-only">Log</span></th>
        </tr>
      </thead>
      <tbody>
        {#each result.tasks as t (t.upid)}
          <tr>
            <td data-label="Status"><StatusBadge state={t.state} /></td>
            <td data-label="Art" class="nowrap">{KIND_LABEL[t.kind]}</td>
            <td data-label="Job / Objekt">
              <div>{objectLabel(t)}</div>
              {#if t.state === 'running'}
                <div class="prog"><Progress progress={t.progress} /></div>
              {:else if t.state !== 'ok'}
                <div class="small status-text">{t.statusText}</div>
              {/if}
              {#if guestSummary(t)}<div class="small muted">{guestSummary(t)}</div>{/if}
              {#each (t.guests ?? []).filter((g) => g.state === 'error' || g.state === 'warning') as g (g.vmid)}
                <div class="small g-{g.state}"><Icon name={g.state === 'error' ? 'error' : 'warning'} size={12} /> {g.vmid}{g.message ? `: ${g.message}` : ''}</div>
              {/each}
            </td>
            <td data-label="Ort" class="small">{t.source === 'pve' ? `PVE · ${t.node}` : `PBS · ${t.node}`}{#if t.source === 'pbs' && t.workerId}<div class="muted mono">{t.workerId}</div>{/if}</td>
            <td data-label="Start"><When t={t.start} /></td>
            <td data-label="Dauer" class="nowrap">{t.end !== undefined ? duration(t.end - t.start) : duration(clock.now - t.start)}</td>
            <td class="actions"><button class="btn" onclick={() => openLog(t, title(t))}><Icon name="log" /> Log</button></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if result.total > result.tasks.length}
    <div class="more"><button class="btn" onclick={() => (limit += PAGE)}>Weitere {Math.min(PAGE, result.total - result.tasks.length)} laden</button></div>
  {/if}
{/if}

<style>
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin-bottom: 12px;
  }
  h1 {
    font-size: 1.25rem;
  }
  .head p {
    margin: 0;
  }
  .filters {
    padding: 12px 14px;
    display: grid;
    gap: 12px;
    margin-bottom: 14px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 16px;
    align-items: flex-end;
  }
  .field {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .field.grow {
    flex: 1 1 220px;
  }
  .field.grow input {
    width: 100%;
  }
  .field select {
    max-width: 100%;
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  legend {
    float: left;
    margin-right: 4px;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--border);
    background: var(--surface);
    border-radius: 999px;
    padding: 3px 11px;
    font-size: 0.85rem;
    cursor: pointer;
    min-height: 30px;
  }
  .toggle[aria-pressed='true'] {
    border-color: var(--accent-strong);
    background: color-mix(in srgb, var(--accent-strong) 12%, var(--surface));
    font-weight: 600;
  }
  .st-ok :global(.icon) {
    color: var(--ok);
  }
  .st-warning :global(.icon) {
    color: var(--warn);
  }
  .st-error :global(.icon) {
    color: var(--err);
  }
  .st-running :global(.icon) {
    color: var(--run);
    animation: none;
  }
  .st-unknown :global(.icon) {
    color: var(--unknown);
  }
  .count {
    margin: 0 0 6px;
  }
  .table-card {
    overflow: hidden;
  }
  .status-text {
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }
  .g-error {
    color: var(--err);
  }
  .g-warning {
    color: var(--warn);
  }
  .prog {
    max-width: 360px;
    margin-top: 6px;
  }
  .actions {
    text-align: right;
  }
  .more {
    margin-top: 12px;
    text-align: center;
  }
  .err {
    color: var(--err);
  }
  .mono {
    overflow-wrap: anywhere;
  }
</style>
