<script lang="ts">
  import type { NotesResponse, Snapshot } from '../../../shared/types.ts';
  import { getJson } from '../lib/api.ts';
  import { bytes } from '../lib/format.ts';
  import { locationLabel } from '../lib/labels.ts';
  import { pbsLabels } from '../lib/state.svelte.ts';
  import Icon from './Icon.svelte';
  import StatusBadge from './StatusBadge.svelte';
  import When from './When.svelte';

  let { snapshots }: { snapshots: Snapshot[] } = $props();
  const labels = $derived(pbsLabels());
  const multiPbs = $derived(new Set(snapshots.map((s) => s.location.pbs)).size > 1 || labels.size > 1);

  const locations = $derived([...new Set(snapshots.map((s) => locationLabel(s.location, labels, multiPbs)))]);
  let locFilter = $state('');
  const shown = $derived(locFilter ? snapshots.filter((s) => locationLabel(s.location, labels, multiPbs) === locFilter) : snapshots);

  let notes = $state<Record<string, string | undefined>>({});
  let notesError = $state<Record<string, string | undefined>>({});
  const key = (s: Snapshot) => `${s.location.pbs}|${s.location.datastore}|${s.location.ns}|${s.time}`;

  async function loadNotes(s: Snapshot): Promise<void> {
    const k = key(s);
    if (notes[k] !== undefined) {
      notes[k] = undefined;
      return;
    }
    try {
      const r = await getJson<NotesResponse>('/api/notes', {
        pbs: s.location.pbs,
        store: s.location.datastore,
        ns: s.location.ns,
        type: s.type,
        id: s.id,
        time: s.time,
      });
      notes[k] = r.notes || '(keine Notiz)';
      notesError[k] = undefined;
    } catch (e) {
      notesError[k] = e instanceof Error ? e.message : String(e);
    }
  }
</script>

{#if snapshots.length === 0}
  <p class="muted small">Keine Snapshots vorhanden.</p>
{:else}
  {#if locations.length > 1}
    <div class="loc-filter" role="group" aria-label="Nach Ort filtern">
      <button class="toggle" aria-pressed={locFilter === ''} onclick={() => (locFilter = '')}>Alle Orte ({snapshots.length})</button>
      {#each locations as l (l)}
        <button class="toggle" aria-pressed={locFilter === l} onclick={() => (locFilter = l)}>
          {l} ({snapshots.filter((s) => locationLabel(s.location, labels, multiPbs) === l).length})
        </button>
      {/each}
    </div>
  {/if}
  <table class="data stack snaps">
    <caption class="sr-only">Snapshots</caption>
    <thead>
      <tr>
        <th>Zeitpunkt</th>
        <th>Ort</th>
        <th class="num">Größe</th>
        <th>Verify</th>
        <th>Kopien</th>
        <th>Notiz</th>
      </tr>
    </thead>
    <tbody>
      {#each shown as s (key(s))}
        {@const k = key(s)}
        <tr>
          <td data-label="Zeitpunkt">
            <When t={s.time} />
          </td>
          <td data-label="Ort">
            <span class="chip">{locationLabel(s.location, labels, multiPbs)}</span>
            <div class="flags">
              {#if s.protected}<span class="flag" title="Geschützt: wird von Prune nicht entfernt"><Icon name="shield" size={13} /> geschützt</span>{/if}
              {#if s.encrypted}<span class="flag muted" title="Clientseitig verschlüsselt"><Icon name="lock" size={13} /> verschlüsselt</span>{/if}
            </div>
          </td>
          <td data-label="Größe" class="num nowrap">{bytes(s.size)}</td>
          <td data-label="Verify">
            {#if s.verify === 'ok'}<StatusBadge state="ok" label="verifiziert" />
            {:else if s.verify === 'failed'}<StatusBadge state="error" label="fehlgeschlagen" />
            {:else}<StatusBadge state="unknown" label="nicht verifiziert" />{/if}
          </td>
          <td data-label="Kopien">
            {#if s.copies.length}
              {#each s.copies as c (c.pbs + c.datastore + c.ns)}
                <span class="chip copy"><Icon name="copy" size={12} /> {locationLabel(c, labels, multiPbs)}</span>
              {/each}
            {:else if s.syncedBy.length}
              <span class="small muted">noch nicht kopiert ({s.syncedBy.join(', ')})</span>
            {:else}
              <span class="small muted">keine</span>
            {/if}
            {#if s.copies.length && s.syncedBy.length}<div class="small muted">per {s.syncedBy.join(', ')}</div>{/if}
          </td>
          <td data-label="Notiz">
            {#if s.comment}<div class="comment">{s.comment}</div>{/if}
            <button class="btn ghost small" onclick={() => void loadNotes(s)} aria-expanded={notes[k] !== undefined}>
              <Icon name="note" size={13} /> {notes[k] !== undefined ? 'Notiz ausblenden' : 'Notiz anzeigen'}
            </button>
            {#if notes[k] !== undefined}<pre class="notes">{notes[k]}</pre>{/if}
            {#if notesError[k]}<div class="small err">{notesError[k]}</div>{/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
{/if}

<style>
  .loc-filter {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 4px 0 8px;
  }
  .toggle {
    border: 1px solid var(--border);
    background: var(--surface);
    border-radius: 999px;
    padding: 2px 10px;
    font-size: 0.8rem;
    cursor: pointer;
    min-height: 28px;
  }
  .toggle[aria-pressed='true'] {
    border-color: var(--accent-strong);
    background: color-mix(in srgb, var(--accent-strong) 12%, var(--surface));
    font-weight: 600;
  }
  .snaps {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .flags {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    margin-top: 4px;
  }
  .flag {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 0.78rem;
  }
  .copy {
    margin: 0 4px 4px 0;
  }
  .comment {
    overflow-wrap: anywhere;
  }
  .notes {
    margin: 4px 0 0;
    padding: 8px;
    background: var(--surface-2);
    border-radius: var(--radius-sm);
    white-space: pre-wrap;
    font: inherit;
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  .err {
    color: var(--err);
  }
</style>
