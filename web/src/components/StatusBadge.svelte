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
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 9px 2px 7px;
    border-radius: 999px;
    font-size: var(--fs-footnote);
    font-weight: 600;
    white-space: nowrap;
    color: var(--c);
    background: color-mix(in srgb, var(--c) var(--tint), transparent);
    border: 1px solid color-mix(in srgb, var(--c) 30%, transparent);
  }
  .compact {
    padding: 3px;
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
