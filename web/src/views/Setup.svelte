<script lang="ts">
  import Brand from '../components/Brand.svelte';
  import Icon from '../components/Icon.svelte';
  import { sendJson } from '../lib/api.ts';
  import { auth, loadMe } from '../lib/state.svelte.ts';

  let username = $state('admin');
  let password = $state('');
  let repeat = $state('');
  let busy = $state(false);
  let error = $state<string | undefined>();

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (password !== repeat) {
      error = 'Die Passwörter stimmen nicht überein.';
      return;
    }
    busy = true;
    error = undefined;
    try {
      await sendJson('POST', '/api/setup', { username, password });
      password = repeat = '';
      await loadMe();
      location.hash = '#/settings?s=proxmox';
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<main class="setup">
  <div class="card box">
    <Brand />
    <h1>Ersteinrichtung</h1>
    {#if auth.me?.setupAllowed}
      <p class="muted">
        Lege das erste Admin-Konto an. Danach richtest du in den Einstellungen die Proxmox-Zugänge, weitere Benutzer und
        optional OIDC ein.
      </p>
      {#if error}<p class="msg-err" role="alert"><Icon name="error" /> {error}</p>{/if}
      <form onsubmit={submit}>
        <label class="field">
          <span class="label">Benutzername</span>
          <input type="text" name="username" autocomplete="username" required bind:value={username} />
        </label>
        <label class="field">
          <span class="label">Passwort</span>
          <input type="password" name="password" autocomplete="new-password" minlength="12" required bind:value={password} />
          <span class="hint">Mindestens 12 Zeichen.</span>
        </label>
        <label class="field">
          <span class="label">Passwort wiederholen</span>
          <input type="password" name="repeat" autocomplete="new-password" minlength="12" required bind:value={repeat} />
        </label>
        <button class="btn primary wide" type="submit" disabled={busy}><Icon name="user" /> Admin anlegen</button>
      </form>
    {:else}
      <p class="msg-err"><Icon name="lock" /> Die Ersteinrichtung ist nur aus dem lokalen Netz möglich.</p>
      <p class="small muted">
        Öffne den Monitor von einem Gerät im selben Netz oder lege den ersten Benutzer im Container an:
        <code>node server/cli.ts user add admin</code>
      </p>
    {/if}
  </div>
</main>

<style>
  .setup {
    min-height: 100vh;
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: max(24px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  }
  .box {
    width: min(420px, 100%);
    padding: 28px 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  h1 {
    font-size: var(--fs-title2);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  p {
    margin: 0;
  }
</style>
