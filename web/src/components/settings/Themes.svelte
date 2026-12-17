<script lang="ts">
  import type { ThemeAdminInfo } from '../../../../shared/types.ts';
  import { send, sendJson } from '../../lib/api.ts';
  import Icon from '../Icon.svelte';

  let {
    themes,
    defaultId,
    disabled = false,
    onchange,
  }: { themes: ThemeAdminInfo[]; defaultId: string; disabled?: boolean; onchange: (t: ThemeAdminInfo[]) => void } = $props();

  let file = $state<File | undefined>();
  let id = $state('');
  let busy = $state(false);
  let error = $state<string | undefined>();
  let done = $state<string | undefined>();

  function pick(e: Event): void {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    file = f;
    done = undefined;
    if (f && !id) {
      id = f.name
        .replace(/\.zip$/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
    }
  }

  async function upload(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!file) return;
    busy = true;
    error = undefined;
    done = undefined;
    try {
      const r = await send<{ themes: ThemeAdminInfo[] }>('POST', `/api/themes/upload?id=${encodeURIComponent(id)}`, file, 'application/zip');
      onchange(r.themes);
      done = `Design „${id}“ installiert.`;
      file = undefined;
      id = '';
      (e.currentTarget as HTMLFormElement).reset();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function remove(t: ThemeAdminInfo): Promise<void> {
    if (!confirm(`Design „${t.label}“ löschen?`)) return;
    busy = true;
    error = undefined;
    try {
      onchange((await sendJson<{ themes: ThemeAdminInfo[] }>('DELETE', `/api/themes/${encodeURIComponent(t.id)}`)).themes);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  const origin = (t: ThemeAdminInfo) => (!t.custom ? 'eingebaut' : t.removable ? 'hochgeladen' : 'Ordner THEMES_DIR');
</script>

<div class="themes">
  <ul class="list">
    {#each themes as t (t.id)}
      <li>
        <img src="/theme/{t.id}/favicon.svg" alt="" width="20" height="20" />
        <strong>{t.label}</strong>
        <span class="chip small mono">{t.id}</span>
        <span class="small muted">{origin(t)}</span>
        {#if t.id === defaultId}<span class="chip small">Standard</span>{/if}
        <span class="spacer"></span>
        {#if t.removable}
          <button class="btn danger" disabled={disabled || busy} onclick={() => remove(t)} aria-label="{t.label} löschen"><Icon name="trash" /></button>
        {/if}
      </li>
    {/each}
  </ul>

  <form onsubmit={upload}>
    <h4>Eigenes Design hochladen</h4>
    <p class="small muted">
      ZIP mit <span class="mono">theme.css</span> und optional <span class="mono">theme.json</span>, Logos und Favicons, je höchstens
      512 KB. Aufbau und Beispiel: <span class="mono">docs/themes.md</span> im Repo.
    </p>
    <div class="grid">
      <input type="file" accept=".zip,application/zip" required onchange={pick} aria-label="ZIP-Datei" />
      <input type="text" required pattern="[a-z0-9][a-z0-9\-]*" maxlength="40" placeholder="Name (a-z, 0-9, -)" bind:value={id} aria-label="Name des Designs" />
      <button class="btn primary" type="submit" disabled={disabled || busy || !file}><Icon name="upload" /> Hochladen</button>
    </div>
  </form>
  {#if error}<p class="msg-err small" role="alert">{error}</p>{/if}
  {#if done}<p class="msg-ok small" role="status"><Icon name="ok" size={14} /> {done} Als Standard im Bereich „Anzeige & Bewertung“ wählen.</p>{/if}
</div>

<style>
  .themes {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 6px 10px;
    flex-wrap: wrap;
  }
  .spacer {
    flex: 1;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr minmax(160px, 220px) auto;
    gap: 8px;
    align-items: center;
  }
  h4 {
    margin: 0;
    font-size: 0.9rem;
  }
  p {
    margin: 0;
  }
  @media (max-width: 760px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
