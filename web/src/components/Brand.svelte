<script lang="ts">
  // Logo of the active theme + product name. Like the wordmark: first word in
  // `text`, second in `accent-strong`, same weight.
  import { activeDesign, scheme } from '../lib/state.svelte.ts';

  // Until /api/themes answered, the default theme's logo comes from /theme.css's theme.
  const id = $derived(activeDesign());
  const src = $derived(id ? `/theme/${id}/logo-${scheme.resolved}.svg` : undefined);
</script>

<a class="brand" href="#/" aria-label="PBS Monitor, zur Übersicht">
  {#if src}
    <img class="mark" {src} alt="" width="34" height="34" />
  {:else}
    <span class="mark" aria-hidden="true"></span>
  {/if}
  <span class="name"><span>PBS</span> <span class="accent">Monitor</span></span>
</a>

<style>
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    text-decoration: none;
    color: var(--text);
    min-width: 0;
    min-height: var(--control-h);
  }
  .mark {
    flex: none;
    display: inline-block;
    width: 34px;
    height: 34px;
  }
  .name {
    font-family: var(--font-brand);
    font-weight: 500;
    font-size: var(--fs-title3);
    letter-spacing: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .accent {
    color: var(--accent-strong);
  }
</style>
