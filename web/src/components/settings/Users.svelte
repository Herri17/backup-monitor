<script lang="ts">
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
    if (!confirm(`Benutzer „${u.name}“ löschen?`)) return;
    await call(() => sendJson('DELETE', `/api/users/${encodeURIComponent(u.name)}`));
  }
</script>

<div class="users">
  {#if users.length === 0}
    <p class="small muted">Keine lokalen Benutzer. Anmeldung nur über OIDC oder den Reverse Proxy.</p>
  {:else}
    <table class="data">
      <thead><tr><th>Benutzer</th><th>Rolle</th><th></th></tr></thead>
      <tbody>
        {#each users as u (u.name)}
          <tr>
            <td>
              {u.name}
              {#if self(u)}<span class="chip small">du</span>{/if}
              {#if u.env}<span class="chip small" title="AUTH_LOCAL_USER, nur per Umgebung änderbar"><Icon name="lock" size={12} /> Umgebung</span>{/if}
            </td>
            <td>
              <select value={u.role} disabled={disabled || busy || u.env || self(u)} onchange={(e) => setRole(u, e.currentTarget.value)} aria-label="Rolle von {u.name}">
                <option value="admin">Admin</option>
                <option value="viewer">Leser</option>
              </select>
            </td>
            <td class="act">
              {#if !u.env}
                <button class="btn" disabled={disabled || busy} onclick={() => ((resetFor = u.name), (resetPw = ''))}><Icon name="key" /> Passwort</button>
                {#if !self(u)}
                  <button class="btn danger" disabled={disabled || busy} onclick={() => remove(u)} aria-label="{u.name} löschen"><Icon name="trash" /></button>
                {/if}
              {/if}
            </td>
          </tr>
          {#if resetFor === u.name}
            <tr>
              <td colspan="3">
                <form class="inline" onsubmit={reset}>
                  <input type="password" autocomplete="new-password" minlength="12" required placeholder="Neues Passwort für {u.name} (mind. 12 Zeichen)" bind:value={resetPw} />
                  <button class="btn primary" type="submit" disabled={busy}>Setzen</button>
                  <button class="btn ghost" type="button" onclick={() => (resetFor = undefined)}>Abbrechen</button>
                </form>
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
  {/if}

  <form class="add" onsubmit={add}>
    <h4>Benutzer hinzufügen</h4>
    <div class="grid">
      <input type="text" required placeholder="Benutzername" autocomplete="off" bind:value={name} aria-label="Benutzername" />
      <input type="password" required minlength="12" placeholder="Passwort (mind. 12 Zeichen)" autocomplete="new-password" bind:value={password} aria-label="Passwort" />
      <select bind:value={role} aria-label="Rolle">
        <option value="viewer">Leser: nur Übersicht</option>
        <option value="admin">Admin: auch Einstellungen</option>
      </select>
      <button class="btn primary" type="submit" disabled={disabled || busy}><Icon name="plus" /> Hinzufügen</button>
    </div>
  </form>
  {#if error}<p class="msg-err small" role="alert">{error}</p>{/if}
</div>

<style>
  .users {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .act {
    text-align: right;
    white-space: nowrap;
  }
  .inline,
  .grid {
    display: grid;
    grid-template-columns: 1fr auto auto;
    gap: 8px;
  }
  .grid {
    grid-template-columns: minmax(140px, 1fr) minmax(180px, 1.2fr) auto auto;
  }
  h4 {
    margin: 0 0 6px;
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
