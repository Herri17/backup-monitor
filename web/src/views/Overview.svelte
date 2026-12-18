<script lang="ts">
  import type { Job, JobKind, TaskRun } from '../../../shared/types.ts';
  import BackupGrid from '../components/BackupGrid.svelte';
  import Icon from '../components/Icon.svelte';
  import JobTable from '../components/JobTable.svelte';
  import { openLog } from '../components/LogDialog.svelte';
  import Progress from '../components/Progress.svelte';
  import { bytes, dateTime, duration, percent } from '../lib/format.ts';
  import { KIND_LABEL, KIND_ORDER, KIND_SECTION } from '../lib/labels.ts';
  import { clock, guests, jobs, navigate, pbsLabels, status, wantGuests } from '../lib/state.svelte.ts';

  wantGuests();

  const data = $derived(jobs.data);
  const counts = $derived(status.data?.counts);
  const byKind = $derived.by(() => {
    const m = new Map<JobKind, Job[]>();
    for (const j of data?.jobs ?? []) m.set(j.kind, [...(m.get(j.kind) ?? []), j]);
    return m;
  });
  const jobByKey = $derived(new Map((data?.jobs ?? []).map((j) => [j.key, j])));
  const problems = $derived((counts?.jobs.error ?? 0) + (counts?.jobs.warning ?? 0));
  const guestProblems = $derived((counts?.guests.stale ?? 0) + (counts?.guests.none ?? 0));
  const labels = $derived(pbsLabels());

  function taskTitle(t: TaskRun): string {
    const j = t.jobKey ? jobByKey.get(t.jobKey) : undefined;
    return j ? `${KIND_LABEL[t.kind]}: ${j.label}` : `${KIND_LABEL[t.kind]}: ${t.workerId || t.type}`;
  }

  const headline = $derived.by(() => {
    if (!counts) return '';
    if (status.data && !status.data.mock && status.data.sources.length === 0) return 'Noch nichts eingerichtet';
    if (counts.jobs.error > 0) return counts.jobs.error === 1 ? 'Ein Job ist fehlgeschlagen' : `${counts.jobs.error} Jobs sind fehlgeschlagen`;
    if ((counts.guests.unknown ?? 0) > 0) return 'Der Backup-Stand ist gerade nicht vollständig bekannt';
    if (guestProblems > 0) return guestProblems === 1 ? 'Ein Gast hat kein aktuelles Backup' : `${guestProblems} Gäste haben kein aktuelles Backup`;
    if (counts.jobs.warning > 0) return 'Alles gesichert, mit Warnungen';
    return 'Alles gesichert';
  });
</script>

{#if !data && jobs.loading}
  <p class="muted">Daten werden geladen …</p>
{:else if data}
  <section class="tiles" aria-label="Zusammenfassung">
    <p class="headline">{headline}</p>
    <a class="tile card" href="#/history?state=running">
      <span class="tile-label">{#if counts?.running}<span class="dot s-run" aria-hidden="true"></span>{/if}Läuft gerade</span>
      <span class="tile-value">{counts?.running ?? 0}</span>
      <span class="tile-sub small muted">{counts?.running ? (counts.running > 1 ? 'Tasks' : 'Task') : 'nichts aktiv'}</span>
    </a>
    <a class="tile card" href="#/history?state=error,warning">
      <span class="tile-label">{#if problems}<span class="dot" class:s-err={counts?.jobs.error} class:s-warn={!counts?.jobs.error} aria-hidden="true"></span>{/if}Jobs ohne Fehler</span>
      <span class="tile-value">{counts?.jobs.ok ?? 0}<span class="of">von {(data?.jobs ?? []).filter((j) => j.enabled).length}</span></span>
      <span class="tile-sub small muted">
        {#if problems}{counts?.jobs.error ?? 0} Fehler · {counts?.jobs.warning ?? 0} Warnungen{:else}keine Fehler{/if}
      </span>
    </a>
    <a class="tile card" href="#/guests">
      <span class="tile-label">{#if guestProblems}<span class="dot s-warn" aria-hidden="true"></span>{/if}Gäste gesichert</span>
      <span class="tile-value">{counts?.guests.ok ?? 0}<span class="of">von {(counts?.guests.ok ?? 0) + guestProblems + (counts?.guests.unknown ?? 0)}</span></span>
      <span class="tile-sub small muted">
        {#if counts?.guests.unknown}{`${counts.guests.unknown} unbekannt · `}{/if}{counts?.guests.stale ?? 0} veraltet · {counts?.guests.none ?? 0} ohne · {counts?.guests.unscheduled ?? 0} nicht eingeplant
      </span>
    </a>
    <a class="tile card" href="#/orphans">
      <span class="tile-label">Verwaist</span>
      <span class="tile-value">{counts?.orphans ?? 0}</span>
      <span class="tile-sub small muted">Gruppen ohne Gast in PVE</span>
    </a>
  </section>

  {#if guests.data}
    <section class="block" aria-labelledby="grid-h">
      <div class="block-head">
        <h2 id="grid-h">Backups der letzten 14 Tage</h2>
        <a class="btn ghost small" href="#/guests"><Icon name="server" /> Alle Gäste</a>
      </div>
      <BackupGrid guests={guests.data.guests} now={clock.now} />
    </section>
  {/if}

  <section class="block" aria-labelledby="running-h">
    <h2 id="running-h">Laufende Tasks</h2>
    {#if data.running.length === 0}
      <p class="muted small empty">Gerade läuft nichts</p>
    {:else}
      <div class="running">
        {#each data.running as t (t.upid)}
          <article class="card run">
            <div class="run-head">
              <div>
                <h3>{taskTitle(t)}</h3>
                <div class="small muted">{t.source === 'pve' ? `Node ${t.node}` : t.node} · seit {dateTime(t.start)} · {duration(clock.now - t.start)}</div>
              </div>
              <button class="btn" onclick={() => openLog(t, taskTitle(t))}><Icon name="log" /> Log</button>
            </div>
            <Progress progress={t.progress} />
          </article>
        {/each}
      </div>
    {/if}
  </section>

  {#each KIND_ORDER as kind (kind)}
    {@const list = byKind.get(kind) ?? []}
    {#if list.length}
      <section class="block" aria-labelledby="h-{kind}">
        <div class="block-head">
          <h2 id="h-{kind}">{KIND_SECTION[kind]}</h2>
          <button class="btn ghost small" onclick={() => navigate('history', { kind })}><Icon name="clock" /> Historie</button>
        </div>
        <div class="card table-card">
          <JobTable jobs={list} caption={KIND_SECTION[kind]} />
        </div>
      </section>
    {/if}
  {/each}

  {#if data.datastores.length}
    <section class="block" aria-labelledby="ds-h">
      <h2 id="ds-h">Datastores</h2>
      <div class="datastores">
        {#each data.datastores as ds (ds.pbs + ds.store)}
          {@const frac = ds.total ? (ds.used ?? 0) / ds.total : undefined}
          <div class="card ds">
            <div class="ds-head">
              <h3>{ds.store}</h3>
              <span class="small muted">{labels.get(ds.pbs) ?? ds.pbs}</span>
            </div>
            {#if ds.comment}<div class="small muted">{ds.comment}</div>{/if}
            {#if frac !== undefined}
              <Progress
                progress={{ fraction: frac, label: `${bytes(ds.used)} von ${bytes(ds.total)} belegt (${percent(frac)})` }}
                tone={frac > 0.9 ? 'err' : frac > 0.8 ? 'warn' : 'neutral'}
              />
            {/if}
            {#if ds.estimatedFull}<div class="small muted">Voll voraussichtlich am {dateTime(ds.estimatedFull).slice(0, 10)}</div>{/if}
            {#if ds.namespaces.length > 1}<div class="small muted">{ds.namespaces.length} Namespaces</div>{/if}
          </div>
        {/each}
      </div>
    </section>
  {/if}
{:else if jobs.error}
  <p class="muted">{jobs.error}</p>
{/if}

<style>
  .tiles {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin-bottom: 24px;
  }
  .headline {
    grid-column: 1 / -1;
    margin: 0 0 4px;
    font-size: var(--fs-title2);
    font-weight: 500;
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 16px 20px;
    text-decoration: none;
    color: var(--text);
    transition: border-color 0.15s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .tile:hover {
    border-color: var(--text-muted);
  }
  .tile-label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-footnote);
    color: var(--text-muted);
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--unknown);
  }
  .dot.s-run {
    background: var(--run);
  }
  .dot.s-err {
    background: var(--err);
  }
  .dot.s-warn {
    background: var(--warn);
  }
  .tile-value {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: var(--fs-title1);
    font-weight: 500;
    line-height: 1.15;
  }
  .of {
    font-size: var(--fs-body);
    font-weight: 400;
    color: var(--text-muted);
  }
  .block {
    margin-bottom: 32px;
  }
  .block > h2,
  .block-head {
    margin-bottom: 12px;
  }
  .block-head :global(.btn) {
    flex: none;
    white-space: nowrap;
  }
  .block-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }
  .empty {
    margin: 0;
  }
  .table-card {
    overflow: hidden;
  }
  .running {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 12px;
  }
  .run {
    padding: 16px 20px;
    display: grid;
    gap: 12px;
  }
  .run-head {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    align-items: flex-start;
  }
  .datastores {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 12px;
  }
  .ds {
    padding: 16px 20px;
    display: grid;
    gap: 8px;
  }
  .ds-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  @media (max-width: 900px) {
    .tiles {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 420px) {
    .running {
      grid-template-columns: 1fr;
    }
    .tile-value {
      font-size: var(--fs-title2);
    }
  }
</style>
