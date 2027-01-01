<script lang="ts">
  // Absolute time (TT.MM.JJJJ HH:MM) with relative time below.
  import { dateTime, relative } from '../lib/format.svelte.ts';
  import { clock } from '../lib/state.svelte.ts';

  let { t, empty = '–', inline = false }: { t: number | undefined; empty?: string; inline?: boolean } = $props();
</script>

{#if t === undefined}
  <span class="muted">{empty}</span>
{:else}
  <time datetime={new Date(t * 1000).toISOString()} class:inline>
    <span class="abs nowrap">{dateTime(t)}</span>
    <span class="rel muted small nowrap">{relative(t, clock.now)}</span>
  </time>
{/if}

<style>
  time {
    display: inline-flex;
    flex-direction: column;
  }
  time.inline {
    flex-direction: row;
    gap: 6px;
    align-items: baseline;
  }
</style>
