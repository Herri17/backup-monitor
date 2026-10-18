<script lang="ts">
  import type { Guest, GuestHealth, GuestSnapshotsResponse } from '../../../shared/types.ts';
  import Icon from '../components/Icon.svelte';
  import SnapshotTable from '../components/SnapshotTable.svelte';
  import StatusBadge from '../components/StatusBadge.svelte';
  import When from '../components/When.svelte';
  import { getJson } from '../lib/api.ts';
  import { HEALTH_LABEL, HEALTH_STATE, locationLabel } from '../lib/labels.ts';
  import { guests, jobs, pbsLabels, route, status, wantGuests } from '../lib/state.svelte.ts';

  wantGuests();

  const HEALTHS: GuestHealth[] = ['ok', 'stale', 'none', 'unscheduled', 'unknown'];
  const p = $derived(route.params);
  const healthFilter = $derived((p.get('health') ?? '').split(',').filter((h): h is GuestHealth => (HEALTHS as string[]).includes(h)));
  const typeFilter = $derived(p.get('type') ?? '');
  const nodeFilter = $derived(p.get('node') ?? '');
  let search = $state(route.params.get('q') ?? '');

  function setParam(key: string, value: string): void {
    const next = new URLSearchParams(route.params);
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    history.replaceState(null, '', `#/guests${qs ? '?' + qs : ''}`);
    route.params = next;
  }
  function toggleHealth(h: GuestHealth): void {
    const list = healthFilter.includes(h) ? healthFilter.filter((x) => x !== h) : [...healthFilter, h];
    setParam('health', list.join(','));
  }

  const all = $derived(guests.data?.guests ?? []);
  const nodes = $derived([...new Set(all.map((g) => g.node))].sort());
  const multiInstance = $derived(new Set(all.map((g) => g.instance)).size > 1);
  const labels = $derived(pbsLabels());
  const multiPbs = $derived(labels.size > 1);
  const jobLabel = $derived(new Map((jobs.data?.jobs ?? []).map((j) => [j.key, j.label])));

  const filtered = $derived.by(() => {
    const q = search.trim().toLowerCase();
    return all.filter(
      (g) =>
        (healthFilter.length === 0 || healthFilter.includes(g.health)) &&
        (!typeFilter || g.type === typeFilter) &&
        (!nodeFilter || g.node === nodeFilter) &&
        (!q || String(g.vmid).includes(q) || g.name.toLowerCase().includes(q)),
    );
  });
  const countBy = $derived(Object.fromEntries(HEALTHS.map((h) => [h, all.filter((g) => g.health === h).length])) as Record<GuestHealth, number>);

  let open = $state<Record<string, boolean>>({});
  let detail = $state<Record<string, GuestSnapshotsResponse | undefined>>({});
  let detailError = $state<Record<string, string | undefined>>({});
  const gkey = (g: Guest) => `${g.instance}/${g.vmid}`;

  async function toggle(g: Guest): Promise<void> {
    const k = gkey(g);
    open[k] = !open[k];
    if (open[k]) {
      try {
        detail[k] = await getJson<GuestSnapshotsResponse>(`/api/guests/${encodeURIComponent(g.instance)}/${g.vmid}/snapshots`);
        detailError[k] = undefined;
      } catch (e) {
        detailError[k] = e instanceof Error ? e.message : String(e);
      }
    }
  }
</script>

<div class="head">
  <h1>Gäste</h1>
  <p class="small muted">Als veraltet gilt ein Gast, dessen letztes Backup älter als {status.data?.staleHours ?? 26} Stunden ist.</p>
</div>

<div class="filters card">
  <label class="field grow">
    <span class="small muted">Suche</span>
    <input
      type="search"
      placeholder="Name oder VMID"
      bind:value={search}
      oninput={() => setParam('q', search.trim())}
    />
  </label>
  <label class="field">
    <span class="small muted">Typ</span>
    <select value={typeFilter} onchange={(e) => setParam('type', e.currentTarget.value)}>
      <option value="">VM und CT</option>
      <option value="qemu">VM</option>
      <option value="lxc">CT</option>
    </select>
  </label>
  <label class="field">
    <span class="small muted">Node</span>
    <select value={nodeFilter} onchange={(e) => setParam('node', e.currentTarget.value)}>
      <option value="">Alle Nodes</option>
      {#each nodes as n (n)}<option value={n}>{n}</option>{/each}
    </select>
  </label>
  <fieldset>
    <legend class="sr-only">Zustand</legend>
    {#each HEALTHS.filter((h) => h !== 'unknown' || countBy.unknown > 0) as h (h)}
      <button type="button" class="toggle h-{h}" aria-pressed={healthFilter.includes(h)} onclick={() => toggleHealth(h)}>
        <Icon name={HEALTH_STATE[h]} size={13} />
        {HEALTH_LABEL[h]} ({countBy[h]})
      </button>
    {/each}
  </fieldset>
</div>

{#if !guests.data && guests.loading}
  <p class="muted">Wird geladen …</p>
{:else if guests.error && !guests.data}
  <p class="err">{guests.error}</p>
{:else if filtered.length === 0}
  <p class="muted">Kein Gast passt zu dieser Auswahl.</p>
{:else}
  <div class="card table-card">
    <table class="data stack">
      <caption class="sr-only">Gäste und ihre Backups</caption>
      <thead>
        <tr>
          <th>Zustand</th>
          <th class="num">VMID</th>
          <th>Name</th>
          <th>Node</th>
          <th>Letztes Backup</th>
          <th class="num">Snapshots</th>
          <th>Orte</th>
          <th><span class="sr-only">Details</span></th>
        </tr>
      </thead>
      <tbody>
        {#each filtered as g (gkey(g))}
          {@const k = gkey(g)}
          <tr class:expanded={open[k]}>
            <td data-label="Zustand">
              <StatusBadge state={HEALTH_STATE[g.health]} label={HEALTH_LABEL[g.health]} />
            </td>
            <td data-label="VMID" class="num mono">{g.vmid}</td>
            <td data-label="Name">
              <div class="name">{g.name}</div>
              <div class="small muted">
                {g.type === 'qemu' ? 'VM' : 'CT'}{g.status !== 'running' ? ` · ${g.status}` : ''}{g.template ? ' · Vorlage' : ''}{multiInstance ? ` · ${g.instance}` : ''}
              </div>
              {#each g.issues as issue (issue)}
                <div class="small issue"><Icon name="warning" size={12} /> {issue}</div>
              {/each}
            </td>
            <td data-label="Node">{g.node}</td>
            <td data-label="Letztes Backup"><When t={g.latest} empty="keins" /></td>
            <td data-label="Snapshots" class="num">{g.snapshotCount}</td>
            <td data-label="Orte">
              <div class="chips">
                {#each g.locations as l (l.pbs + l.datastore + l.ns)}<span class="chip">{locationLabel(l, labels, multiPbs)}</span>{/each}
              </div>
              {#if g.jobs.length}<div class="small muted">{g.jobs.map((j) => jobLabel.get(j) ?? j).join(', ')}</div>{/if}
            </td>
            <td class="actions">
              <button class="btn" aria-expanded={!!open[k]} onclick={() => void toggle(g)} disabled={g.snapshotCount === 0}>
                <span class="chev" class:rot={open[k]}><Icon name="chevron" /></span> Snapshots
              </button>
            </td>
          </tr>
          {#if open[k]}
            <tr class="detail-row">
              <td colspan="8">
                {#if detailError[k]}
                  <p class="err small">{detailError[k]}</p>
                {:else if !detail[k]}
                  <p class="muted small">Wird geladen …</p>
                {:else}
                  <SnapshotTable snapshots={detail[k]!.snapshots} />
                {/if}
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
  </div>
  <p class="small muted">{filtered.length} von {all.length} Gästen</p>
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
    display: flex;
    flex-wrap: wrap;
    gap: 10px 16px;
    align-items: flex-end;
    margin-bottom: 14px;
  }
  .field {
    display: grid;
    gap: 2px;
  }
  .field.grow {
    flex: 1 1 200px;
  }
  .field.grow input {
    width: 100%;
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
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
  .h-ok :global(.icon) {
    color: var(--ok);
  }
  .h-stale :global(.icon) {
    color: var(--warn);
  }
  .h-none :global(.icon) {
    color: var(--err);
  }
  .h-unknown :global(.icon),
  .h-unscheduled :global(.icon) {
    color: var(--unknown);
  }
  .table-card {
    overflow: hidden;
  }
  .name {
    font-weight: 600;
  }
  .issue {
    color: var(--warn);
    overflow-wrap: anywhere;
    max-width: 380px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .actions {
    text-align: right;
  }
  .chev {
    display: inline-flex;
    transition: transform 0.15s;
  }
  .chev.rot {
    transform: rotate(90deg);
  }
  .detail-row > td {
    background: var(--surface-2);
    padding: 10px 12px 14px;
  }
  .err {
    color: var(--err);
  }
</style>
