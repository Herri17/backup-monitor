<script lang="ts">
  import { dateTime, time } from '../lib/format.svelte.ts';

  // today: only the time, otherwise date and time
  const dateTimeShort = (t: number) => (dateTime(t).slice(0, 10) === dateTime(clock.now).slice(0, 10) ? time(t) : dateTime(t));
  import { auth, clock, route, status } from '../lib/state.svelte.ts';
  import Icon from './Icon.svelte';

  const problems = $derived((status.data?.sources ?? []).filter((s) => s.state === 'down' || s.state === 'stale'));
  const offlineNodes = $derived(
    (status.data?.sources ?? []).flatMap((s) => (s.nodes ?? []).filter((n) => !n.online).map((n) => ({ source: s.label, node: n.node }))),
  );
</script>

{#if status.error && !status.data}
  <div class="banner err" role="alert">
    <Icon name="error" />
    <div>
      <strong>Der PBS Monitor antwortet gerade nicht.</strong>
      <div class="small">{status.error}</div>
    </div>
  </div>
{:else if status.error}
  <div class="banner warn" role="status">
    <Icon name="warning" />
    <div>Keine Verbindung zum PBS Monitor. Angezeigt wird der Stand von {time(status.data?.generatedAt)}.</div>
  </div>
{/if}

{#if status.data && !status.data.mock && status.data.sources.length === 0 && route.view !== 'settings'}
  <div class="banner warn" role="status">
    <Icon name="server" />
    <div>
      <strong>Noch kein Proxmox eingerichtet.</strong>
      {#if auth.me?.admin}
        <a href="#/settings?s=proxmox">In den Einstellungen</a> PVE und/oder PBS mit einem Lese-Token hinzufügen.
      {:else}
        Ein Admin muss PVE und/oder PBS in den Einstellungen hinzufügen.
      {/if}
    </div>
  </div>
{/if}

{#each problems as p (p.source + p.instance)}
  <div class="banner {p.state === 'down' ? 'err' : 'warn'}" role="status">
    <Icon name={p.state === 'down' ? 'error' : 'warning'} />
    <div>
      {#if p.state === 'down'}
        <strong>{p.label} ist gerade nicht erreichbar.</strong>
        {#if p.lastOk}Angezeigt wird der Stand von {time(p.lastOk)}.{:else}Es liegen noch keine Daten vor.{/if}
      {:else}
        <strong>{p.label} antwortet nur teilweise.</strong>
        {#if p.failing?.length}{`Nicht aktuell: ${p.failing.join(', ')}. `}{/if}
        {#if p.dataAsOf}{`Stand dieser Daten: ${dateTimeShort(p.dataAsOf)}.`}{:else}Dafür liegen noch keine Daten vor.{/if}
      {/if}
      {#if p.error}<div class="small detail">{p.error}</div>{/if}
    </div>
  </div>
{/each}

{#each offlineNodes as n (n.node)}
  <div class="banner warn" role="status">
    <Icon name="server" />
    <div>Node <strong>{n.node}</strong> ist offline. Seine Tasks und Gäste zeigen den letzten bekannten Stand.</div>
  </div>
{/each}

<style>
  .banner {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 10px 14px;
    border-radius: var(--radius);
    border: 1px solid color-mix(in srgb, var(--c) 40%, transparent);
    background: color-mix(in srgb, var(--c) var(--tint), var(--surface));
    margin-bottom: 10px;
  }
  .banner :global(.icon) {
    color: var(--c);
    margin-top: 3px;
  }
  .err {
    --c: var(--err);
  }
  .warn {
    --c: var(--warn);
  }
  .detail {
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }
</style>
