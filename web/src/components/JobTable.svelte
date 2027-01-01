<script lang="ts">
  import type { Job, JobRun, RunState } from '../../../shared/types.ts';
  import { duration } from '../lib/format.svelte.ts';
  import { KIND_LABEL } from '../lib/labels.ts';
  import { navigate } from '../lib/state.svelte.ts';
  import Icon from './Icon.svelte';
  import { openLog } from './LogDialog.svelte';
  import Progress from './Progress.svelte';
  import StatusBadge from './StatusBadge.svelte';
  import When from './When.svelte';

  let { jobs, caption }: { jobs: Job[]; caption: string } = $props();
  let open = $state<Record<string, boolean>>({});

  function stateOf(j: Job): RunState {
    if (j.current) return 'running';
    return j.lastRun?.state ?? 'unknown';
  }
  function runDuration(r: JobRun | undefined): number | undefined {
    return r?.end !== undefined ? r.end - r.start : undefined;
  }
  function showLog(j: Job, r: JobRun, i = 0): void {
    const t = r.tasks[i];
    if (t) openLog(t, `${KIND_LABEL[j.kind]}: ${j.label}${r.tasks.length > 1 ? ` (${t.node})` : ''}`);
  }
  const guestErrors = (r: JobRun | undefined) => (r?.tasks ?? []).flatMap((t) => (t.guests ?? []).filter((g) => g.state === 'error' || g.state === 'warning'));
</script>

<table class="data stack jobs">
  <caption class="sr-only">{caption}</caption>
  <thead>
    <tr>
      <th class="c-status">Status</th>
      <th>Job</th>
      <th class="c-when">Letzter Lauf</th>
      <th class="c-dur">Dauer</th>
      <th class="c-when">Nächster Lauf</th>
      <th class="c-act"><span class="sr-only">Aktionen</span></th>
    </tr>
  </thead>
  <tbody>
    {#each jobs as j (j.key)}
      {@const st = stateOf(j)}
      {@const issues = guestErrors(j.lastRun)}
      <tr class:expanded={open[j.key]} class:disabled={!j.enabled}>
        <td data-label="Status">
          <StatusBadge state={st} />
          {#if !j.enabled}<div class="small muted">deaktiviert</div>{/if}
        </td>
        <td data-label="Job">
          <div class="job-name">{j.label}</div>
          <div class="small muted">{j.target}{#if j.schedule}{' · '}<span class="sched"><Icon name="calendar" size={12} /> <span class="mono">{j.schedule}</span></span>{/if}</div>
          {#if issues.length}
            <div class="small issues">
              {#each issues as g (g.vmid)}
                <span class="issue s-{g.state}"><Icon name={g.state === 'error' ? 'error' : 'warning'} size={12} /> {g.vmid}{g.message ? `: ${g.message}` : ''}</span>
              {/each}
            </div>
          {/if}
          {#if j.current}
            <div class="current"><Progress progress={j.current.progress} /></div>
          {/if}
        </td>
        <td data-label="Letzter Lauf">
          {#if j.current}
            <span class="small muted">läuft seit</span>
            <When t={j.current.start} />
          {:else}
            <When t={j.lastRun?.start} empty="noch nie" />
          {/if}
          {#if j.lastRun && st !== 'running' && j.lastRun.state !== 'ok'}
            <div class="small status-text">{j.lastRun.statusText}</div>
          {/if}
        </td>
        <td data-label="Dauer" class="nowrap">{j.current ? '–' : duration(runDuration(j.lastRun))}</td>
        <td data-label="Nächster Lauf">
          {#if j.enabled}
            <When t={j.nextRun} empty="nicht geplant" />
            {#if j.nextRunSource === 'computed'}<div class="small muted" title="Aus dem Zeitplan berechnet">berechnet</div>{/if}
          {:else}
            <span class="muted">–</span>
          {/if}
        </td>
        <td class="actions"><div class="act">
          {#if j.current ?? j.lastRun}
            {@const r = (j.current ?? j.lastRun)!}
            {#if r.tasks.length > 1}
              {#each r.tasks as t, i (t.upid)}
                <button class="btn" onclick={() => showLog(j, r, i)}><Icon name="log" /> Log {t.node}</button>
              {/each}
            {:else if r.tasks[0]?.upid}
              <button class="btn" onclick={() => showLog(j, r)}><Icon name="log" /> Log</button>
            {/if}
          {/if}
          <button
            class="btn ghost"
            aria-expanded={!!open[j.key]}
            aria-label="Details zu {j.label}"
            onclick={() => (open[j.key] = !open[j.key])}
          >
            <span class="chev" class:rot={open[j.key]}><Icon name="chevron" /></span>
          </button>
        </div></td>
      </tr>
      {#if open[j.key]}
        <tr class="detail-row">
          <td colspan="6">
            <dl class="details">
              {#each j.details as d (d.label)}
                <div><dt>{d.label}</dt><dd>{d.value}</dd></div>
              {/each}
              <div><dt>Instanz</dt><dd>{j.instance}</dd></div>
              <div><dt>ID</dt><dd class="mono">{j.id}</dd></div>
            </dl>
            <button class="btn" onclick={() => navigate('history', { job: j.key })}><Icon name="clock" /> Historie dieses Jobs</button>
          </td>
        </tr>
      {/if}
    {/each}
  </tbody>
</table>

<style>
  /* same column grid in every job table, so the sections line up */
  .jobs {
    table-layout: fixed;
  }
  .c-status {
    width: 130px;
  }
  .c-when {
    width: 170px;
  }
  .c-dur {
    width: 110px;
  }
  .c-act {
    width: 230px;
  }
  .jobs td {
    overflow-wrap: anywhere;
  }
  .job-name {
    font-weight: 600;
  }
  tr.disabled .job-name {
    color: var(--text-muted);
  }
  .sched {
    white-space: nowrap;
  }
  .current {
    margin-top: 8px;
    max-width: 420px;
  }
  .issues {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 4px;
  }
  .issue {
    color: var(--c);
    overflow-wrap: anywhere;
  }
  .issue.s-error {
    --c: var(--err);
  }
  .issue.s-warning {
    --c: var(--warn);
  }
  .status-text {
    color: var(--text-muted);
    overflow-wrap: anywhere;
    max-width: 260px;
  }
  .act {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px;
  }
  .chev {
    display: inline-flex;
    transition: transform 0.15s;
  }
  .chev.rot {
    transform: rotate(90deg);
  }
  .detail-row td {
    background: var(--surface-2);
  }
  .details {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 8px 20px;
    margin: 4px 0 12px;
  }
  .details dt {
    font-size: var(--fs-caption);
    color: var(--text-muted);
  }
  .details dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  @media (max-width: 760px) {
    /* compact card: status + job on top, last/next run side by side */
    .jobs tbody tr:not(.detail-row) {
      display: grid;
      grid-template-columns: 1fr 1fr;
      column-gap: 8px;
    }
    .jobs tbody tr:not(.detail-row) > td:nth-child(1),
    .jobs tbody tr:not(.detail-row) > td:nth-child(2),
    .jobs tbody tr:not(.detail-row) > td:nth-child(6) {
      grid-column: 1 / -1;
    }
    .jobs tbody tr:not(.detail-row) > td:nth-child(1)::before,
    .jobs tbody tr:not(.detail-row) > td:nth-child(2)::before {
      display: none;
    }
    .jobs tbody tr:not(.detail-row) > td:nth-child(4) {
      grid-row: 4;
      grid-column: 1;
    }
    .act {
      justify-content: flex-start;
      padding-top: 4px;
    }
  }
</style>
