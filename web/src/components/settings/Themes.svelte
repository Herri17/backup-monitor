<script lang="ts">
  import { confirmAction } from '../../lib/confirm.svelte.ts';
  import type { ThemeAdminInfo } from '../../../../shared/types.ts';
  import { send, sendJson } from '../../lib/api.ts';
  import DocLink from '../DocLink.svelte';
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
    const form = e.currentTarget as HTMLFormElement; // currentTarget is gone after await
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
      form.reset();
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
  <ul class="rows">
    {#each themes as t (t.id)}
      <li>
        <div class="row-main">
          <div class="row-title">
            <img src="/theme/{t.id}/favicon.svg" alt="" width="24" height="24" />
            <strong>{t.label}</strong>
          </div>
          <span class="small muted">{origin(t)}{t.id === defaultId ? ' · Standard für alle' : ''}</span>
        </div>
        {#if t.removable}
          <div class="row-actions">
            <button class="btn danger icon" disabled={disabled || busy} onclick={() => remove(t)} aria-label="{t.label} löschen" title="Löschen"><Icon name="trash" /></button>
          </div>
        {/if}
      </li>
    {/each}
  </ul>

  <form onsubmit={upload}>
    <div class="label-row">
      <h3>Eigenes Design hochladen</h3>
      <DocLink doc="themes.md" label="Anleitung für eigene Designs" />
    </div>
    <p class="hint">ZIP mit <span class="mono">theme.css</span> (Block für Hell und Dunkel), optional Logos und Favicons.</p>
    <div class="grid">
      <div class="field">
        <span class="label" id="zip-label">ZIP-Datei</span>
        <div class="file-pick">
          <label class="btn">
            <input type="file" accept=".zip,application/zip" required onchange={pick} aria-labelledby="zip-label" />
            <Icon name="upload" /> Auswählen
          </label>
          <span class="file-name">{file?.name ?? 'Keine Datei gewählt'}</span>
        </div>
      </div>
      <label class="field">
        <span class="label">Name</span>
        <input type="text" required pattern="[a-z0-9][a-z0-9\-]*" maxlength="40" bind:value={id} />
        <span class="hint">a-z, 0-9 und Bindestrich. Gleicher Name ersetzt das Design.</span>
      </label>
    </div>
    <div class="controls">
      <button class="btn primary" type="submit" disabled={disabled || busy || !file}>Hochladen</button>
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
  h3 {
    margin: 0;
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
