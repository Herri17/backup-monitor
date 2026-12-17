<script lang="ts">
  import { confirmAction } from '../../lib/confirm.svelte.ts';
  import type { UserInfo } from '../../../../shared/types.ts';
  import { sendJson } from '../../lib/api.ts';
  import { auth } from '../../lib/state.svelte.ts';
  import Icon from '../Icon.svelte';

  let { users, disabled = false, onchange }: { users: UserInfo[]; disabled?: boolean; onchange: (u: UserInfo[]) => void } = $props();

  let name = $state('');
  let password = $state('');
  let role = $state<'admin' | 'viewer'>('viewer');
  let busy = $state(false);
  let error = $state<string | undefined>();
  let resetFor = $state<string | undefined>();
  let resetPw = $state('');

  const self = (u: UserInfo) => auth.me?.method === 'local' && auth.me.user === u.name;

  async function call(fn: () => Promise<{ users: UserInfo[] }>): Promise<boolean> {
    busy = true;
    error = undefined;
    try {
      onchange((await fn()).users);
      return true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      return false;
    } finally {
      busy = false;
    }
  }

  async function add(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (await call(() => sendJson('POST', '/api/users', { name: name.trim(), password, role }))) name = password = '';
  }

  async function setRole(u: UserInfo, r: string): Promise<void> {
    await call(() => sendJson('PUT', `/api/users/${encodeURIComponent(u.name)}`, { role: r }));
  }

  async function reset(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const n = resetFor!;
    if (await call(() => sendJson('PUT', `/api/users/${encodeURIComponent(n)}`, { password: resetPw }))) {
      resetFor = undefined;
      resetPw = '';
    }
  }

  async function remove(u: UserInfo): Promise<void> {
    if (!(await confirmAction(`Benutzer „${u.name}“ löschen?`, 'Löschen', { message: 'Die Anmeldung mit diesem Konto ist danach sofort nicht mehr möglich.', danger: true }))) return;
    await call(() => sendJson('DELETE', `/api/users/${encodeURIComponent(u.name)}`));
  }
</script>

<div class="users">
  {#if users.length === 0}
    <p class="muted">Keine lokalen Benutzer. Anmeldung nur über OIDC oder den Reverse Proxy.</p>
  {:else}
    <ul class="rows">
      {#each users as u (u.name)}
        <li>
          <div class="row-main">
            <div class="row-title">
              <Icon name="user" />
              <strong>{u.name}</strong>
              {#if self(u)}<span class="chip small">du</span>{/if}
              {#if u.env}<span class="chip small" title="AUTH_LOCAL_USER, nur per Umgebung änderbar"><Icon name="lock" size={12} /> Umgebung</span>{/if}
            </div>
            <select class="role" value={u.role} disabled={disabled || busy || u.env || self(u)} onchange={(e) => setRole(u, e.currentTarget.value)} aria-label="Rolle von {u.name}">
              <option value="admin">Admin</option>
              <option value="viewer">Leser</option>
            </select>
          </div>
          {#if !u.env}
            <div class="row-actions">
              <button class="btn icon" disabled={disabled || busy} onclick={() => ((resetFor = u.name), (resetPw = ''))} aria-label="Passwort von {u.name} setzen" title="Passwort setzen"><Icon name="key" /></button>
              {#if !self(u)}
                <button class="btn danger icon" disabled={disabled || busy} onclick={() => remove(u)} aria-label="{u.name} löschen" title="Löschen"><Icon name="trash" /></button>
              {/if}
            </div>
          {/if}
          {#if resetFor === u.name}
            <form class="reset row-wide" onsubmit={reset}>
              <label class="field">
                <span class="label">Neues Passwort für {u.name}</span>
                <input type="password" autocomplete="new-password" minlength="12" required bind:value={resetPw} />
                <span class="hint">Mindestens 12 Zeichen.</span>
              </label>
              <div class="controls">
                <button class="btn primary" type="submit" disabled={busy}>Passwort setzen</button>
                <button class="btn" type="button" onclick={() => (resetFor = undefined)}>Abbrechen</button>
              </div>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <form class="add" onsubmit={add}>
    <h3>Benutzer hinzufügen</h3>
    <div class="grid">
      <label class="field">
        <span class="label">Benutzername</span>
        <input type="text" required autocomplete="off" bind:value={name} />
      </label>
      <label class="field">
        <span class="label">Passwort</span>
        <input type="password" required minlength="12" autocomplete="new-password" bind:value={password} />
        <span class="hint">Mindestens 12 Zeichen.</span>
      </label>
      <label class="field">
        <span class="label">Rolle</span>
        <select bind:value={role}>
          <option value="viewer">Leser: nur Übersicht</option>
          <option value="admin">Admin: auch Einstellungen</option>
        </select>
      </label>
    </div>
    <div class="controls">
      <button class="btn primary" type="submit" disabled={disabled || busy}><Icon name="plus" /> Benutzer hinzufügen</button>
    </div>
  </form>
  {#if error}<p class="msg-err" role="alert">{error}</p>{/if}
</div>

<style>
  .users {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .role {
    width: 10rem;
    max-width: 100%;
    margin-top: 6px;
  }
  .reset {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-width: 420px;
  }
  .add {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
    gap: 16px;
    align-items: start;
  }
  p {
    margin: 0;
  }
</style>
