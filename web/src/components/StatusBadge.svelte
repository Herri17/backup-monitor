<script lang="ts">
  import type { RunState } from '../../../shared/types.ts';
  import { STATE_LABEL } from '../lib/labels.ts';
  import Icon from './Icon.svelte';

  let { state, label, title, compact = false }: { state: RunState; label?: string; title?: string; compact?: boolean } = $props();
  const text = $derived(label ?? STATE_LABEL[state]);
</script>

<span class="badge s-{state}" class:compact {title}>
  <Icon name={state} size={14} />
  {#if compact}<span class="sr-only">{text}</span>{:else}<span>{text}</span>{/if}
</span>

<style>
  /* quiet: icon and text in the status colour, no fill; the icon carries the
     meaning, the colour only supports it */
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--fs-footnote);
    font-weight: 500;
    white-space: nowrap;
    color: var(--c);
  }
  .s-ok {
    --c: var(--ok);
  }
  .s-warning {
    --c: var(--warn);
  }
  .s-error {
    --c: var(--err);
  }
  .s-running {
    --c: var(--run);
  }
  .s-unknown {
    --c: var(--unknown);
  }
</style>
