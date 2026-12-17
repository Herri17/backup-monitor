<script lang="ts">
  import type { OrphanGroup, OrphansResponse, Snapshot } from '../../../shared/types.ts';
  import Icon from '../components/Icon.svelte';
  import SnapshotTable from '../components/SnapshotTable.svelte';
  import When from '../components/When.svelte';
  import { getJson } from '../lib/api.ts';
  import { locationLabel } from '../lib/labels.ts';
  import { pbsLabels, status } from '../lib/state.svelte.ts';

  let result = $state<OrphansResponse | undefined>();
  let error = $state<string | undefined>();
  let open = $state<Record<string, boolean>>({});
  let snaps = $state<Record<string, Snapshot[] | undefined>>({});
  const labels = $derived(pbsLabels());
  const pveMissing = $derived((status.data?.sources ?? []).some((s) => s.source === 'pve' && (s.state === 'down' || s.state === 'pending')));

  async function load(): Promise<void> {
    try {
      result = await getJson<OrphansResponse>('/api/orphans');
      error = undefined;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  $effect(() => {
    void load();
    const id = setInterval(() => void load(), 60_000);
    return () => clearInterval(id);
  });

  const key = (o: OrphanGroup) => `${o.type}/${o.id}`;
  async function toggle(o: OrphanGroup): Promise<void> {
    const k = key(o);
    open[k] = !open[k];
    if (open[k] && !snaps[k]) {
      snaps[k] = (await getJson<{ snapshots: Snapshot[] }>(`/api/groups/${o.type}/${encodeURIComponent(o.id)}/snapshots`)).snapshots;
    }
  }
</script>

<div class="head">
  <h1>Verwaiste Backups</h1>
  <p class="small muted">Backup-Gruppen, deren VMID es in Proxmox VE nicht mehr gibt. Aufräumen geht nur im PBS selbst.</p>
</div>

{#if pveMissing}
  <p class="muted">Solange PVE nicht erreichbar ist, lässt sich nicht prüfen, welche Backups verwaist sind.</p>
{:else if error}
  <p class="err">{error}</p>
{:else if !result}
  <p class="muted">Wird geladen …</p>
{:else if result.orphans.length === 0}
  <p class="muted">Keine verwaisten Backups.</p>
{:else}
  <div class="card table-card">
    <table class="data stack">
      <caption class="sr-only">Verwaiste Backup-Gruppen</caption>
      <thead>
        <tr>
          <th>Gruppe</th>
          <th>Orte</th>
          <th class="num">Snapshots</th>
          <th>Letzter Snapshot</th>
          <th><span class="sr-only">Details</span></th>
        </tr>
      </thead>
      <tbody>
        {#each result.orphans as o (key(o))}
          {@const k = key(o)}
          <tr class:expanded={open[k]}>
            <td data-label="Gruppe"><strong>{o.type === 'vm' ? 'VM' : 'CT'} {o.id}</strong></td>
            <td data-label="Orte">
              {#each o.locations as l (l.location.pbs + l.location.datastore + l.location.ns)}
                <span class="chip">{locationLabel(l.location, labels, labels.size > 1)} · {l.count}</span>
              {/each}
            </td>
            <td data-label="Snapshots" class="num">{o.count}</td>
            <td data-label="Letzter Snapshot"><When t={o.last} /></td>
            <td class="actions">
              <button class="btn" aria-expanded={!!open[k]} onclick={() => void toggle(o)}>
                <span class="chev" class:rot={open[k]}><Icon name="chevron" /></span> Snapshots
              </button>
            </td>
          </tr>
          {#if open[k]}
            <tr class="detail-row">
              <td colspan="5">
                {#if snaps[k]}<SnapshotTable snapshots={snaps[k]!} />{:else}<p class="muted small">Wird geladen …</p>{/if}
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<style>
  .head {
    margin-bottom: 12px;
  }
  h1 {
    font-size: var(--fs-title3);
  }
  .head p {
    margin: 4px 0 0;
  }
  .table-card {
    overflow: hidden;
  }
  .chip {
    margin: 0 4px 4px 0;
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
