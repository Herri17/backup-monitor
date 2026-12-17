<script lang="ts">
  import { activeDesign, applyDesign, applyScheme, auth, design, scheme, type SchemeChoice } from '../../lib/state.svelte.ts';
  import Icon from '../Icon.svelte';

  const SCHEMES: { id: SchemeChoice; label: string; icon: 'monitor' | 'sun' | 'moon' }[] = [
    { id: 'system', label: 'Automatisch', icon: 'monitor' },
    { id: 'light', label: 'Hell', icon: 'sun' },
    { id: 'dark', label: 'Dunkel', icon: 'moon' },
  ];
  const defaultLabel = $derived(design.themes.find((t) => t.id === design.defaultId)?.label ?? design.defaultId);
</script>

<div class="appearance">
  <div class="field">
    <label class="label" for="design-choice">Design</label>
    <select id="design-choice" value={activeDesign()} onchange={(e) => applyDesign(e.currentTarget.value)} disabled={design.themes.length < 2}>
      {#each design.themes as t (t.id)}
        <option value={t.id}>{t.label}{t.id === design.defaultId ? ' (Standard)' : ''}</option>
      {/each}
    </select>
    <p class="hint">Gilt nur in diesem Browser. Standard für alle: „{defaultLabel}“.</p>
  </div>

  <fieldset class="field">
    <legend class="label">Hell oder Dunkel</legend>
    <div class="segmented" role="radiogroup" aria-label="Hell oder Dunkel">
      {#each SCHEMES as s (s.id)}
        <label class:active={scheme.choice === s.id}>
          <input type="radio" name="scheme" value={s.id} checked={scheme.choice === s.id} onchange={() => applyScheme(s.id)} />
          <Icon name={s.icon} />
          <span>{s.label}</span>
        </label>
      {/each}
    </div>
    <p class="hint">Auch oben über das Mond-Symbol. Automatisch folgt dem Gerät.</p>
  </fieldset>
</div>

<style>
  .appearance {
    display: flex;
    flex-direction: column;
    gap: 20px;
    max-width: 560px;
  }
  fieldset {
    border: none;
    padding: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 6px;
  }
  .segmented {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-2);
  }
  .segmented label {
    justify-content: center;
    gap: 6px;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    padding: 0 8px;
    text-align: center;
  }
  .segmented label.active {
    background: var(--surface);
    color: var(--text);
    font-weight: 600;
    box-shadow: var(--shadow);
  }
  .segmented label:has(input:focus-visible) {
    outline: 2px solid var(--accent-strong);
    outline-offset: 1px;
  }
  .segmented input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .segmented span {
    white-space: nowrap;
  }
  /* narrow screens: icon above the text, so "Automatisch" fits without wrapping */
  @media (max-width: 480px) {
    .segmented label {
      flex-direction: column;
      gap: 2px;
      padding: 6px 4px;
      font-size: var(--fs-footnote);
    }
  }
</style>
