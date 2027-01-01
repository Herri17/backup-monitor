<script lang="ts">
  // API tokens: list, create (value shown once), revoke.
  import type { ApiTokenCreated, ApiTokenInfo, ApiTokensResponse } from '../../../../shared/types.ts';
  import { getJson, sendJson } from '../../lib/api.ts';
  import { confirmAction } from '../../lib/confirm.svelte.ts';
  import { dateTime } from '../../lib/format.svelte.ts';
  import Icon from '../Icon.svelte';

  let { disabled = false }: { disabled?: boolean } = $props();

  let tokens = $state<ApiTokenInfo[]>([]);
  let loaded = $state(false);
  let name = $state('');
  let role = $state<'read' | 'admin'>('read');
  let days = $state<number | null>(null);
  let busy = $state(false);
  let error = $state<string | undefined>();
  let created = $state<{ name: string; token: string } | undefined>();
  let copied = $state(false);

  async function load(): Promise<void> {
    try {
      tokens = (await getJson<ApiTokensResponse>('/api/tokens')).tokens;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loaded = true;
    }
  }
  void load();

  async function create(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    busy = true;
    error = undefined;
    try {
      const r = await sendJson<ApiTokenCreated>('POST', '/api/tokens', { name, role, expiresDays: days || undefined });
      tokens = r.tokens;
      created = { name: r.info.name, token: r.token };
      copied = false;
      name = '';
      days = null;
      role = 'read';
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function revoke(t: ApiTokenInfo): Promise<void> {
    if (!(await confirmAction(`Token „${t.name}“ widerrufen?`, 'Widerrufen', { message: 'Anwendungen mit diesem Token verlieren sofort den Zugriff.', danger: true }))) return;
    busy = true;
    error = undefined;
    try {
      tokens = (await sendJson<ApiTokensResponse>('DELETE', `/api/tokens/${t.id}`)).tokens;
      if (created?.name === t.name) created = undefined;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function copy(): Promise<void> {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.token);
      copied = true;
    } catch {
      copied = false;
    }
  }

  const now = Math.floor(Date.now() / 1000);
  const meta = (t: ApiTokenInfo) =>
    [
      t.role === 'admin' ? 'Lesen und Ändern' : 'Nur lesen',
      t.lastUsed ? `zuletzt ${dateTime(t.lastUsed)}` : 'nie benutzt',
      t.expires ? (t.expires <= now ? 'abgelaufen' : `gültig bis ${dateTime(t.expires)}`) : '',
    ]
      .filter(Boolean)
      .join(' · ');
</script>

<div class="tokens">
  {#if created}
    <div class="banner ok created" role="status">
      <p><strong>Token „{created.name}“ angelegt.</strong> Jetzt kopieren: Er wird nur dieses eine Mal angezeigt.</p>
      <code class="mono">{created.token}</code>
      <div class="controls">
        <button class="btn" type="button" onclick={copy}><Icon name={copied ? 'ok' : 'copy'} /> {copied ? 'Kopiert' : 'Kopieren'}</button>
        <button class="btn ghost" type="button" onclick={() => (created = undefined)}>Ausblenden</button>
      </div>
    </div>
  {/if}

  {#if loaded && tokens.length === 0}
    <p class="muted">Noch keine Tokens.</p>
  {:else if tokens.length}
    <ul class="rows">
      {#each tokens as t (t.id)}
        <li>
          <div class="row-main">
            <div class="row-title">
              <Icon name="key" />
              <strong>{t.name}</strong>
            </div>
            <span class="small muted">{meta(t)}</span>
          </div>
          <div class="row-actions">
            <button class="btn danger icon" disabled={disabled || busy} onclick={() => revoke(t)} aria-label="Token {t.name} widerrufen" title="Widerrufen"><Icon name="trash" /></button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}

  <form onsubmit={create}>
    <h3>Neuer Token</h3>
    <div class="grid">
      <label class="field">
        <span class="label">Name</span>
        <input type="text" required maxlength="60" placeholder="Grafana" bind:value={name} />
      </label>
      <label class="field">
        <span class="label">Recht</span>
        <select bind:value={role}>
          <option value="read">Nur lesen</option>
          <option value="admin">Lesen und Ändern</option>
        </select>
      </label>
      <label class="field">
        <span class="label">Gültig für</span>
        <span class="unit-input" style="--unit-w: 4ch">
          <input type="number" inputmode="numeric" min="1" max="3650" placeholder="unbegrenzt" bind:value={days} />
          <span class="unit" aria-hidden="true">Tage</span>
        </span>
      </label>
    </div>
    <div class="controls">
      <button class="btn primary" type="submit" disabled={disabled || busy}><Icon name="plus" /> Token anlegen</button>
    </div>
  </form>
  {#if error}<p class="msg-err" role="alert">{error}</p>{/if}
</div>

<style>
  .tokens {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .created {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .created code {
    display: block;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--surface);
    border: 1px solid var(--border);
    user-select: all;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h3 {
    margin: 0;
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
