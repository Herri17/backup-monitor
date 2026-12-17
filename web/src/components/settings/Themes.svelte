<script lang="ts">
  import { confirmAction } from '../../lib/confirm.svelte.ts';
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
    if (!(await confirmAction(`Design „${t.label}“ löschen?`, 'Löschen', { message: 'Wer das Design gewählt hat, sieht danach das Standard-Design.', danger: true }))) return;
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
        <img src="/theme/{t.id}/favicon.svg" alt="" width="24" height="24" />
        <div class="name">
          <strong>{t.label}</strong>
          <span class="chip mono">{t.id}</span>
          {#if t.id === defaultId}<span class="chip">Standard</span>{/if}
          <span class="small muted">{origin(t)}</span>
        </div>
        {#if t.removable}
          <button class="btn danger icon" disabled={disabled || busy} onclick={() => remove(t)} aria-label="{t.label} löschen" title="Löschen"><Icon name="trash" /></button>
        {/if}
      </li>
    {/each}
  </ul>

  <form onsubmit={upload}>
    <h3>Eigenes Design hochladen</h3>
    <p class="muted">
      ZIP mit <span class="mono">theme.css</span> und optional <span class="mono">theme.json</span>, Logos und Favicons, je höchstens 512 KB. Die
      <span class="mono">theme.css</span> enthält einen Block für Hell und einen für Dunkel; das Symbol oben schaltet dann zwischen beiden. Fehlt der
      dunkle Block, gilt im Dunkelmodus das Basis-Design. Aufbau und Beispiel: <span class="mono">docs/themes.md</span> im Repo.
    </p>
    <div class="grid">
      <label class="field">
        <span class="label">ZIP-Datei</span>
        <input type="file" accept=".zip,application/zip" required onchange={pick} />
      </label>
      <label class="field">
        <span class="label">Name</span>
        <input type="text" required pattern="[a-z0-9][a-z0-9\-]*" maxlength="40" bind:value={id} />
        <span class="hint">Kleinbuchstaben, Ziffern und Bindestrich. Gleicher Name ersetzt das Design.</span>
      </label>
    </div>
    <div class="controls">
      <button class="btn primary" type="submit" disabled={disabled || busy || !file}><Icon name="upload" /> Design hochladen</button>
    </div>
  </form>
  {#if error}<p class="msg-err" role="alert">{error}</p>{/if}
  {#if done}<p class="msg-ok" role="status"><Icon name="ok" /> {done} Als Standard im Bereich „Anzeige & Bewertung“ wählen, für dich selbst unter „Darstellung“.</p>{/if}
</div>

<style>
  .themes {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    min-height: calc(var(--control-h) + 20px);
  }
  li + li {
    border-top: 1px solid var(--border);
  }
  .name {
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    min-width: 0;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
    gap: 16px;
    align-items: start;
  }
  p {
    margin: 0;
  }
</style>
