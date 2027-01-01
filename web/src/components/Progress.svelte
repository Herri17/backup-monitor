<script lang="ts">
  import type { Progress } from '../../../shared/types.ts';
  import { percent } from '../lib/format.svelte.ts';

  let { progress, tone = 'run' }: { progress: Progress | undefined; tone?: 'run' | 'ok' | 'warn' | 'err' | 'neutral' } = $props();
  const fraction = $derived(Math.max(0, Math.min(1, progress?.fraction ?? 0)));
</script>

<div class="progress">
  <div
    class="track"
    role="progressbar"
    aria-valuemin="0"
    aria-valuemax="100"
    aria-valuenow={progress ? Math.round(fraction * 100) : undefined}
    aria-valuetext={progress?.label ?? (progress ? percent(fraction) : 'unbestimmt')}
  >
    {#if progress}
      <div class="bar t-{tone}" style:transform="scaleX({fraction})"></div>
    {:else}
      <div class="bar t-{tone} indeterminate"></div>
    {/if}
  </div>
  <div class="label small">
    {#if progress}{progress.label ?? percent(fraction)}{:else}<span class="muted">Fortschritt nicht verfügbar</span>{/if}
  </div>
</div>

<style>
  .progress {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .track {
    height: 4px;
    border-radius: 2px;
    background: var(--border);
    overflow: hidden;
  }
  .bar {
    height: 100%;
    transform-origin: left;
    transition: transform 0.4s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .t-run {
    background: var(--run);
  }
  .t-ok {
    background: var(--ok);
  }
  .t-warn {
    background: var(--warn);
  }
  .t-err {
    background: var(--err);
  }
  .t-neutral {
    background: var(--accent);
  }
  .indeterminate {
    width: 30%;
    animation: slide 1.8s ease-in-out infinite;
  }
  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(340%);
    }
  }
  .label {
    overflow-wrap: anywhere;
  }
</style>
