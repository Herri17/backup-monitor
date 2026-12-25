<script lang="ts">
  import Brand from '../components/Brand.svelte';
  import Icon from '../components/Icon.svelte';
  import { sendJson } from '../lib/api.ts';
  import { docUrl } from '../lib/docs.ts';
  import { auth, loadMe } from '../lib/state.svelte.ts';

  let username = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state<string | undefined>(auth.error);

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    busy = true;
    error = undefined;
    try {
      await sendJson('POST', '/api/auth/login', { username, password });
      password = '';
      await loadMe();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<main class="login">
  <div class="card box">
    <Brand />
    <h1>{auth.me?.mode === 'locked' ? 'Zugriff gesperrt' : 'Anmelden'}</h1>
    {#if error}<p class="err" role="alert"><Icon name="error" /> {error}</p>{/if}

    {#if auth.me?.methods.oidc}
      <a class="btn primary wide" href="/auth/oidc/start"><Icon name="shield" /> Anmelden mit {auth.me.methods.oidc.label}</a>
    {/if}

    {#if auth.me?.methods.local}
      {#if auth.me.methods.oidc}<p class="or small muted"><span>oder</span></p>{/if}
      <form onsubmit={submit}>
        <label class="field">
          <span class="label">Benutzername</span>
          <input name="username" autocomplete="username" required bind:value={username} />
        </label>
        <label class="field">
          <span class="label">Passwort</span>
          <input name="password" type="password" autocomplete="current-password" required bind:value={password} />
        </label>
        <button class="btn wide" class:primary={!auth.me.methods.oidc} type="submit" disabled={busy}>
          <Icon name="lock" /> Anmelden
        </button>
      </form>
    {/if}

    {#if auth.me?.mode === 'locked'}
      <p class="muted">Die gespeicherten Einstellungen sind unbrauchbar. Damit niemand ohne Anmeldung hineinkommt, bleibt der Monitor zu, bis sie auf dem Server repariert sind.</p>
      <a href={docUrl('troubleshooting.md#zugriff-gesperrt')} target="_blank" rel="noopener noreferrer">Anleitung</a>
    {:else if !auth.me?.methods.local && !auth.me?.methods.oidc}
      <p class="muted">Keine Anmeldeart verfügbar. Bitte den Betreiber fragen.</p>
    {/if}
  </div>
</main>

<style>
  .login {
    min-height: 100vh;
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: max(24px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  }
  .box {
    width: min(380px, 100%);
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
  .or {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
  }
  .or::before,
  .or::after {
    content: '';
    flex: 1;
    border-top: 1px solid var(--border);
  }
  .err {
    color: var(--err);
    margin: 0;
  }
</style>
