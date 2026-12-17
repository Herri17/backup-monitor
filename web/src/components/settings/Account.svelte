<script lang="ts">
  import { sendJson } from '../../lib/api.ts';
  import { auth } from '../../lib/state.svelte.ts';
  import Icon from '../Icon.svelte';

  let current = $state('');
  let password = $state('');
  let repeat = $state('');
  let busy = $state(false);
  let error = $state<string | undefined>();
  let done = $state(false);

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    done = false;
    if (password !== repeat) {
      error = 'Die neuen Passwörter stimmen nicht überein.';
      return;
    }
    busy = true;
    error = undefined;
    try {
      await sendJson('POST', '/api/auth/password', { current, password });
      current = password = repeat = '';
      done = true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  const how = $derived(
    auth.me?.method === 'oidc' ? 'über OIDC' : auth.me?.method === 'proxy' ? 'über den Reverse Proxy' : auth.me?.method === 'local' ? 'lokal' : 'ohne Anmeldung (Demo)',
  );
</script>

<div class="account">
  <p>
    Angemeldet {auth.me?.user ? `als ${auth.me.user} ` : ''}{how}, Rolle {auth.me?.admin ? 'Admin' : 'Leser'}.
  </p>
  {#if auth.me?.method === 'local'}
    <form onsubmit={submit}>
      <h3>Passwort ändern</h3>
      <label class="field">
        <span class="label">Aktuelles Passwort</span>
        <input type="password" autocomplete="current-password" required bind:value={current} />
      </label>
      <label class="field">
        <span class="label">Neues Passwort</span>
        <input type="password" autocomplete="new-password" minlength="12" required bind:value={password} />
        <span class="hint">Mindestens 12 Zeichen.</span>
      </label>
      <label class="field">
        <span class="label">Neues Passwort wiederholen</span>
        <input type="password" autocomplete="new-password" minlength="12" required bind:value={repeat} />
      </label>
      <div class="actions">
        <button class="btn primary" type="submit" disabled={busy}>Passwort ändern</button>
        {#if error}<span class="msg-err" role="alert">{error}</span>{/if}
        {#if done}<span class="msg-ok" role="status"><Icon name="ok" /> Geändert. Andere Anmeldungen dieses Kontos enden.</span>{/if}
      </div>
    </form>
  {:else}
    <p class="muted">Das Passwort verwaltet der Anmeldedienst.</p>
  {/if}
</div>

<style>
  .account,
  form {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 480px;
  }
  .actions {
    display: flex;
    gap: 12px;
    align-items: center;
    flex-wrap: wrap;
  }
  p {
    margin: 0;
  }
</style>
