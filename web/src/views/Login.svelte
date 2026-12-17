<script lang="ts">
  import Brand from '../components/Brand.svelte';
  import Icon from '../components/Icon.svelte';
  import { sendJson } from '../lib/api.ts';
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
    <h1>Anmelden</h1>
    {#if error}<p class="err" role="alert"><Icon name="error" /> {error}</p>{/if}

    {#if auth.me?.methods.oidc}
      <a class="btn primary wide" href="/auth/oidc/start"><Icon name="shield" /> Anmelden mit {auth.me.methods.oidc.label}</a>
    {/if}

    {#if auth.me?.methods.local}
      {#if auth.me.methods.oidc}<p class="or small muted"><span>oder</span></p>{/if}
      <form onsubmit={submit}>
        <label>
          <span>Benutzername</span>
          <input name="username" autocomplete="username" required bind:value={username} />
        </label>
        <label>
          <span>Passwort</span>
          <input name="password" type="password" autocomplete="current-password" required bind:value={password} />
        </label>
        <button class="btn wide" class:primary={!auth.me.methods.oidc} type="submit" disabled={busy}>
          <Icon name="lock" /> Anmelden
        </button>
      </form>
    {/if}

    {#if !auth.me?.methods.local && !auth.me?.methods.oidc}
      <p class="muted">Keine Anmeldeart verfügbar. Bitte den Betreiber fragen.</p>
    {/if}
  </div>
</main>

<style>
  .login {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px 16px;
  }
  .box {
    width: min(380px, 100%);
    padding: 28px 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  h1 {
    font-size: 1.2rem;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 0.875rem;
  }
  input {
    font: inherit;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 8px 10px;
    min-height: 40px;
  }
  .wide {
    justify-content: center;
    min-height: 40px;
    width: 100%;
    text-decoration: none;
  }
  .primary {
    background: var(--accent-strong);
    border-color: var(--accent-strong);
    color: var(--on-accent);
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
