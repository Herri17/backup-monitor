<script lang="ts" module>
  export const settingsDialog = $state({ open: false });
</script>

<script lang="ts">
  import type { SettingsResponse } from '../../../shared/types.ts';
  import { getJson, sendJson } from '../lib/api.ts';
  import { auth } from '../lib/state.svelte.ts';
  import Icon from './Icon.svelte';

  let dialog: HTMLDialogElement | undefined = $state();
  let s = $state<SettingsResponse | undefined>();
  let error = $state<string | undefined>();
  let busy = $state(false);

  $effect(() => {
    if (settingsDialog.open && dialog && !dialog.open) {
      s = undefined;
      error = undefined;
      dialog.showModal();
      getJson<SettingsResponse>('/api/settings').then(
        (r) => (s = r),
        (e: unknown) => (error = e instanceof Error ? e.message : String(e)),
      );
    }
  });

  async function setLocal(enabled: boolean): Promise<void> {
    if (!enabled && auth.me?.method === 'local' && !confirm('Du bist lokal angemeldet und wirst danach abgemeldet. Weiter?')) {
      return;
    }
    busy = true;
    error = undefined;
    try {
      s = await sendJson<SettingsResponse>('PUT', '/api/settings', { localLoginEnabled: enabled });
      if (!enabled && auth.me?.method === 'local') location.reload();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} onclose={() => (settingsDialog.open = false)} aria-labelledby="settings-title">
  <header>
    <h2 id="settings-title">Einstellungen</h2>
    <button class="btn ghost" onclick={() => dialog?.close()} aria-label="Schließen"><Icon name="close" /></button>
  </header>
  <div class="body">
    {#if error}<p class="err" role="alert">{error}</p>{/if}
    {#if !s && !error}<p class="muted">Wird geladen …</p>{/if}
    {#if s}
      <section>
        <h3>Anmeldung</h3>
        <label class="row">
          <input
            type="checkbox"
            checked={s.localLoginEnabled}
            disabled={busy || !s.localConfigured || !s.oidcConfigured || !s.writable}
            onchange={(e) => void setLocal(e.currentTarget.checked)}
          />
          <span>Lokale Anmeldung mit Benutzername und Passwort erlauben</span>
        </label>
        <p class="small muted">
          {#if !s.localConfigured}
            Keine lokale Anmeldung eingerichtet (AUTH_LOCAL_USER).
          {:else if !s.oidcConfigured}
            Abschalten geht nur, wenn OIDC eingerichtet ist. Sonst könnte sich niemand mehr anmelden.
          {:else if !s.writable}
            Nicht speicherbar: DATA_DIR ist nicht beschreibbar (Volume für /data einhängen).
          {:else}
            Abgeschaltet gilt nur noch die Anmeldung über OIDC. Wieder einschalten geht hier oder im Container:
            <code class="mono">node server/cli.ts local-login enable</code>
          {/if}
        </p>
      </section>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    width: min(520px, calc(100vw - 32px));
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: var(--backdrop, rgb(0 0 0 / 50%));
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
  }
  .body {
    padding: 16px;
  }
  h3 {
    margin-bottom: 10px;
  }
  .row {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    min-height: 32px;
  }
  .row input {
    margin-top: 4px;
    accent-color: var(--accent-strong);
  }
  .err {
    color: var(--err);
  }
  code {
    overflow-wrap: anywhere;
  }
</style>
