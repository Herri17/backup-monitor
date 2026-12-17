<script lang="ts">
  // Form for a group of settings fields. Only changed values are sent.
  // Locked fields (set in the environment) are shown read-only.
  import type { SettingsFieldState } from '../../../../shared/types.ts';
  import Icon from '../Icon.svelte';

  let {
    fields,
    disabled = false,
    onsave,
  }: {
    fields: SettingsFieldState[];
    disabled?: boolean;
    onsave: (values: Record<string, string | null>) => Promise<void>;
  } = $props();

  // draft values; secrets: undefined = unchanged, '' with removeSecret = delete
  let draft = $state<Record<string, string>>({});
  let removeSecret = $state<Record<string, boolean>>({});
  let editSecret = $state<Record<string, boolean>>({});
  let busy = $state(false);
  let error = $state<string | undefined>();
  let saved = $state(false);

  // reset the draft whenever new data arrives from the server
  $effect(() => {
    const next: Record<string, string> = {};
    for (const f of fields) if (f.kind !== 'secret') next[f.key] = f.value;
    draft = next;
    removeSecret = {};
    editSecret = {};
  });

  const basic = $derived(fields.filter((f) => !f.advanced));
  const advanced = $derived(fields.filter((f) => f.advanced));

  function changes(): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const f of fields) {
      if (f.locked) continue;
      if (f.kind === 'secret') {
        if (removeSecret[f.key]) out[f.key] = null;
        else if (editSecret[f.key] && draft[f.key]) out[f.key] = draft[f.key]!;
      } else if ((draft[f.key] ?? '') !== f.value) out[f.key] = draft[f.key]?.trim() ? draft[f.key]!.trim() : null;
    }
    return out;
  }
  const dirty = $derived(Object.keys(changes()).length > 0);

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    busy = true;
    error = undefined;
    saved = false;
    try {
      await onsave(changes());
      saved = true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

{#snippet field(f: SettingsFieldState)}
  <div class="field" class:locked={f.locked}>
    <label for="f-{f.key}">
      {f.label}
      {#if f.locked}<span class="chip small" title="Per Umgebungsvariable {f.key} festgelegt, nur dort änderbar"><Icon name="lock" size={12} /> Umgebung</span>{/if}
    </label>
    {#if f.kind === 'secret'}
      {#if f.locked}
        <p class="small muted">{f.secretSet ? 'Gesetzt (Umgebung)' : 'Nicht gesetzt'}</p>
      {:else if editSecret[f.key] || !f.secretSet}
        <input
          id="f-{f.key}"
          type="password"
          autocomplete="new-password"
          placeholder={f.secretSet ? 'Neuer Wert' : ''}
          {disabled}
          oninput={() => (editSecret[f.key] = true)}
          bind:value={draft[f.key]}
        />
      {:else}
        <div class="secret">
          <span class="small" class:muted={removeSecret[f.key]}>{removeSecret[f.key] ? 'Wird entfernt' : '•••••••• gesetzt'}</span>
          <button type="button" class="btn" {disabled} onclick={() => ((editSecret[f.key] = true), (removeSecret[f.key] = false))}>Ersetzen</button>
          <button type="button" class="btn danger" {disabled} onclick={() => (removeSecret[f.key] = !removeSecret[f.key])}>
            {removeSecret[f.key] ? 'Doch behalten' : 'Entfernen'}
          </button>
        </div>
      {/if}
    {:else if f.kind === 'select'}
      <select id="f-{f.key}" disabled={disabled || f.locked} bind:value={draft[f.key]}>
        {#if !f.options?.some((o) => o.value === draft[f.key])}<option value={draft[f.key] ?? ''}>{draft[f.key] || `Standard (${f.default ?? '–'})`}</option>{/if}
        {#each f.options ?? [] as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
      </select>
    {:else}
      <input
        id="f-{f.key}"
        type={f.kind === 'number' ? 'number' : 'text'}
        min={f.min}
        max={f.max}
        placeholder={f.placeholder ?? (f.default ? `Standard: ${f.default}` : '')}
        disabled={disabled || f.locked}
        bind:value={draft[f.key]}
      />
    {/if}
    {#if f.help || f.kind === 'list'}
      <p class="help small muted">
        {f.help ?? ''}{f.kind === 'list' ? ' Mehrere Werte mit Komma trennen.' : ''}
      </p>
    {/if}
  </div>
{/snippet}

<form onsubmit={save}>
  {#each basic as f (f.key)}{@render field(f)}{/each}
  {#if advanced.length}
    <details>
      <summary class="small">Erweitert</summary>
      {#each advanced as f (f.key)}{@render field(f)}{/each}
    </details>
  {/if}
  <div class="actions">
    <button class="btn primary" type="submit" disabled={disabled || busy || !dirty}>Speichern</button>
    {#if error}<span class="msg-err small" role="alert">{error}</span>{/if}
    {#if saved && !dirty && !error}<span class="msg-ok small" role="status"><Icon name="ok" size={14} /> Übernommen</span>{/if}
  </div>
</form>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 640px;
  }
  label {
    font-weight: 500;
    font-size: 0.9rem;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .help {
    margin: 0;
  }
  .secret {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .secret span {
    min-width: 120px;
  }
  details {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  details[open] > summary {
    margin-bottom: 14px;
  }
  summary {
    cursor: pointer;
    color: var(--text-muted);
  }
  details > :global(.field + .field) {
    margin-top: 14px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  p {
    margin: 0;
  }
</style>
