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
      <h4>Passwort ändern</h4>
      <label>
        <span>Aktuelles Passwort</span>
        <input type="password" autocomplete="current-password" required bind:value={current} />
      </label>
      <label>
        <span>Neues Passwort <span class="muted">(mindestens 12 Zeichen)</span></span>
        <input type="password" autocomplete="new-password" minlength="12" required bind:value={password} />
      </label>
      <label>
        <span>Neues Passwort wiederholen</span>
        <input type="password" autocomplete="new-password" minlength="12" required bind:value={repeat} />
      </label>
      <div class="actions">
        <button class="btn primary" type="submit" disabled={busy}>Passwort ändern</button>
        {#if error}<span class="msg-err small" role="alert">{error}</span>{/if}
        {#if done}<span class="msg-ok small" role="status"><Icon name="ok" size={14} /> Geändert. Andere Anmeldungen dieses Kontos enden.</span>{/if}
      </div>
    </form>
  {:else}
    <p class="small muted">Das Passwort verwaltet der Anmeldedienst.</p>
  {/if}
</div>

<style>
  .account,
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-width: 420px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 0.875rem;
    font-weight: 500;
  }
  .actions {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
  }
  h4 {
    margin: 0;
    font-size: 0.9rem;
  }
  p {
    margin: 0;
  }
</style>
