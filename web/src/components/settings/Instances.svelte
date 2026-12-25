<script lang="ts">
  import { confirmAction } from '../../lib/confirm.svelte.ts';
  // PVE or PBS instances: list, add, edit, delete, fetch fingerprints, test the connection.
  // Saving always sends the complete list of this type; omitted secrets stay as stored.
  import type { FingerprintResult, InstanceInput, InstanceSettings, InstanceTestResult } from '../../../../shared/types.ts';
  import { sendJson } from '../../lib/api.ts';
  import Icon from '../Icon.svelte';
  import { docUrl } from '../../lib/docs.ts';

  let {
    type,
    list,
    locked,
    disabled = false,
    onsave,
  }: {
    type: 'pve' | 'pbs';
    list: InstanceSettings[];
    locked: boolean;
    disabled?: boolean;
    onsave: (list: InstanceInput[]) => Promise<void>;
  } = $props();

  const NAME = $derived(type === 'pve' ? 'Proxmox VE' : 'Proxmox Backup Server');
  const PORT = $derived(type === 'pve' ? 8006 : 8007);
  const TOKEN_HINT = $derived(type === 'pve' ? 'monitor@pve!backup-monitor' : 'monitor@pbs!backup-monitor');

  interface Draft {
    original: string | undefined; // id before editing, undefined = new
    id: string;
    label: string;
    endpoints: { url: string; fingerprint: string; info?: string }[];
    tokenId: string;
    secret: string;
    secretSet: boolean;
  }

  let draft = $state<Draft | undefined>();
  let busy = $state(false);
  let error = $state<string | undefined>();
  let test = $state<InstanceTestResult | undefined>();

  function edit(i?: InstanceSettings): void {
    error = undefined;
    test = undefined;
    draft = i
      ? {
          original: i.id,
          id: i.id,
          label: i.label,
          endpoints: i.endpoints.map((e) => ({ ...e })),
          tokenId: i.tokenId,
          secret: '',
          secretSet: i.secretSet,
        }
      : { original: undefined, id: '', label: '', endpoints: [{ url: '', fingerprint: '' }], tokenId: '', secret: '', secretSet: false };
  }

  /** The stored secret only counts for the saved addresses and fingerprints (checked by the server as well). */
  const targetsChanged = $derived.by(() => {
    const saved = list.find((i) => i.id === draft?.original);
    if (!draft || !saved) return false;
    const key = (e: { url: string; fingerprint: string }) => `${normalizeUrl(e.url)}|${e.fingerprint.replace(/[^0-9a-f]/gi, '').toUpperCase()}`;
    const known = new Set(saved.endpoints.map(key));
    return draft.endpoints.some((e) => e.url && !known.has(key(e)));
  });
  const keepSecret = $derived(Boolean(draft?.secretSet) && !targetsChanged);

  const toInput = (i: InstanceSettings): InstanceInput => ({ id: i.id, label: i.label, endpoints: i.endpoints, tokenId: i.tokenId });

  function normalizeUrl(u: string): string {
    const v = u.trim();
    if (!v) return v;
    const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
    // scheme://host:port, the Proxmox port only when none was typed (kept explicit, also :443)
    const m = /^(https?:\/\/(?:\[[^\]]+\]|[^/:?#]+))(?::(\d+))?/i.exec(withScheme);
    return m ? `${m[1]!.toLowerCase()}:${m[2] ?? PORT}` : v;
  }

  async function fetchFingerprint(i: number): Promise<void> {
    if (!draft) return;
    const ep = draft.endpoints[i]!;
    ep.url = normalizeUrl(ep.url);
    ep.info = 'Wird abgerufen …';
    try {
      const r = await sendJson<FingerprintResult>('POST', '/api/settings/fingerprint', { url: ep.url });
      ep.fingerprint = r.fingerprint;
      ep.info = `${r.subject ?? 'Zertifikat'}${r.selfSigned ? ', selbst signiert' : ''}${r.validTo ? `, gültig bis ${r.validTo}` : ''}. Bitte mit dem Fingerprint in Proxmox vergleichen.`;
    } catch (e) {
      ep.info = e instanceof Error ? e.message : String(e);
    }
  }

  async function runTest(): Promise<void> {
    if (!draft) return;
    busy = true;
    error = undefined;
    test = undefined;
    for (const ep of draft.endpoints) ep.url = normalizeUrl(ep.url);
    try {
      test = await sendJson<InstanceTestResult>('POST', '/api/settings/test', {
        type,
        endpoints: draft.endpoints.map(({ url, fingerprint }) => ({ url, fingerprint })),
        tokenId: draft.tokenId.trim(),
        ...(draft.secret ? { secret: draft.secret } : {}),
        ...(draft.original ? { id: draft.original } : {}),
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!draft) return;
    const d = draft;
    for (const ep of d.endpoints) ep.url = normalizeUrl(ep.url);
    const item: InstanceInput = {
      id: d.id.trim().toLowerCase(),
      label: d.label.trim(),
      endpoints: d.endpoints.filter((x) => x.url).map(({ url, fingerprint }) => ({ url, fingerprint: fingerprint.trim() })),
      tokenId: d.tokenId.trim(),
      ...(d.secret ? { secret: d.secret } : {}),
    };
    if (d.original && d.original !== item.id && !d.secret) {
      error = 'Beim Ändern der ID bitte das Token-Secret erneut eingeben.';
      return;
    }
    const next = list.map((i) => (i.id === d.original ? item : toInput(i)));
    if (!d.original) next.push(item);
    busy = true;
    error = undefined;
    try {
      await onsave(next);
      draft = undefined;
      test = undefined;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function remove(i: InstanceSettings): Promise<void> {
    if (!(await confirmAction(`${NAME} „${i.label || i.id}“ entfernen?`, 'Entfernen', { message: 'Der Zugang (Token) wird dabei gelöscht.', danger: true }))) return;
    busy = true;
    error = undefined;
    try {
      await onsave(list.filter((x) => x.id !== i.id).map(toInput));
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="instances">
  {#if locked}
    <p class="small muted"><Icon name="lock" size={12} /> Die Liste ist per Umgebungsvariable ({type.toUpperCase()}_INSTANCES) festgelegt und nur dort änderbar.</p>
  {/if}
  {#if list.length === 0 && !draft}
    <p class="muted small">Noch kein {NAME} eingerichtet.</p>
  {/if}

  {#each list as i (i.id)}
    {#if draft?.original === i.id}
      {@render form()}
    {:else}
      <div class="item view">
        <div class="row-main">
          <div class="row-title">
            <Icon name="server" />
            <strong>{i.label || i.id}</strong>
            {#if i.locked}<span class="chip small" title="Per Umgebungsvariable festgelegt"><Icon name="lock" size={12} /> Umgebung</span>{/if}
          </div>
        </div>
        {#if !i.locked && !locked}
          <div class="row-actions">
            <button class="btn icon" disabled={disabled || busy || Boolean(draft)} onclick={() => edit(i)} aria-label="{i.label || i.id} bearbeiten" title="Bearbeiten"><Icon name="edit" /></button>
            <button class="btn danger icon" disabled={disabled || busy || Boolean(draft)} onclick={() => remove(i)} aria-label="{i.label || i.id} entfernen" title="Entfernen"><Icon name="trash" /></button>
          </div>
        {/if}
        <ul class="small muted details">
          {#each i.endpoints as e (e.url)}
            <li class="mono">{e.url}</li>
          {/each}
          <li>{i.endpoints.every((e) => e.fingerprint) ? 'Zertifikat gepinnt' : 'System-CAs'} · Token <span class="mono">{i.tokenId}</span>{i.secretSet ? '' : ' · Secret fehlt'}</li>
        </ul>
      </div>
    {/if}
  {/each}

  {#if draft && !draft.original}{@render form()}{/if}

  {#if !draft && !locked}
    <div><button class="btn" disabled={disabled} onclick={() => edit()}><Icon name="plus" /> {NAME} hinzufügen</button></div>
  {/if}
  {#if error && !draft}<p class="msg-err small" role="alert">{error}</p>{/if}
</div>

{#snippet form()}
  {#if draft}
    <form class="item edit" onsubmit={save}>
      <div class="grid">
        <label class="field">
          <span class="label">ID <span class="muted">(intern, a-z 0-9 - _)</span></span>
          <input type="text" required pattern="[a-z0-9][a-z0-9_\-]*" maxlength="32" placeholder={type === 'pve' ? 'homelab' : 'main'} bind:value={draft.id} />
        </label>
        <label class="field">
          <span class="label">Anzeigename</span>
          <input type="text" maxlength="60" placeholder={type === 'pve' ? 'PVE-Cluster' : 'PBS'} bind:value={draft.label} />
        </label>
      </div>

      <fieldset>
        <legend>{type === 'pve' ? 'Endpunkte (alle Nodes des Clusters, Ausfall → nächster)' : 'Endpunkt'}</legend>
        {#each draft.endpoints as ep, n (n)}
          <div class="ep">
            <input type="text" required placeholder="https://192.0.2.2:{PORT}" aria-label="Adresse {n + 1}" bind:value={ep.url} onblur={() => (ep.url = normalizeUrl(ep.url))} />
            <input type="text" class="mono" placeholder="SHA-256-Fingerprint (leer = System-CAs)" aria-label="Fingerprint {n + 1}" bind:value={ep.fingerprint} />
            <button type="button" class="btn" disabled={!ep.url} onclick={() => fetchFingerprint(n)} title="Fingerprint vom Server abrufen"><Icon name="key" /> Abrufen</button>
            {#if draft.endpoints.length > 1}
              <button type="button" class="btn danger icon" onclick={() => draft!.endpoints.splice(n, 1)} aria-label="Endpunkt {n + 1} entfernen" title="Endpunkt entfernen"><Icon name="trash" /></button>
            {/if}
          </div>
          {#if ep.info}<p class="small muted info">{ep.info}</p>{/if}
        {/each}
        {#if type === 'pve'}
          <div><button type="button" class="btn ghost" onclick={() => draft!.endpoints.push({ url: '', fingerprint: '' })}><Icon name="plus" /> Weiterer Node</button></div>
        {/if}
      </fieldset>

      <div class="grid">
        <label class="field">
          <span class="label">Token-ID</span>
          <input type="text" required placeholder={TOKEN_HINT} bind:value={draft.tokenId} />
        </label>
        <label class="field">
          <span class="label">Token-Secret</span>
          <input type="password" autocomplete="new-password" required={!keepSecret} placeholder={keepSecret ? 'Unverändert lassen' : draft.secretSet ? 'Bitte erneut eingeben' : ''} bind:value={draft.secret} />
        </label>
      </div>
      <p class="hint">Nur Leserechte nötig. <a href={docUrl('proxmox.md#api-tokens')} target="_blank" rel="noopener noreferrer">Tokens anlegen</a>{#if draft.secretSet && targetsChanged}{' '}Adresse oder Fingerprint geändert: bitte das Secret erneut eingeben.{/if}</p>

      {#if test}
        <ul class="test small">
          {#each test.results as r (r.url)}
            <li class:msg-ok={r.ok} class:msg-err={!r.ok}><Icon name={r.ok ? 'ok' : 'error'} size={14} /> {r.url}: {r.ok ? `erreichbar, Version ${r.version}` : r.error}</li>
          {/each}
        </ul>
      {/if}
      {#if error}<p class="msg-err small" role="alert">{error}</p>{/if}

      <div class="actions">
        <button class="btn primary" type="submit" disabled={disabled || busy}>Speichern</button>
        <button class="btn" type="button" disabled={busy} onclick={runTest}><Icon name="refresh" /> Verbindung testen</button>
        <button class="btn ghost" type="button" disabled={busy} onclick={() => ((draft = undefined), (error = undefined), (test = undefined))}>Abbrechen</button>
      </div>
    </form>
  {/if}
{/snippet}

<style>
  .instances {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .item {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 12px 14px;
    background: var(--surface);
    min-width: 0;
  }
  .edit {
    display: flex;
    flex-direction: column;
    gap: 16px;
    border-color: var(--accent);
  }
  .view {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 8px 12px;
  }
  .details {
    grid-column: 1 / -1;
    list-style: none;
    margin: 0;
    padding-left: 26px;
    overflow-wrap: anywhere;
  }
  .test {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
    gap: 16px;
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 10px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  legend {
    font-weight: 500;
    padding: 0 4px;
  }
  .ep {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr) auto auto;
    gap: 8px;
    align-items: center;
  }
  .info {
    margin: -4px 0 0;
  }
  .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  p {
    margin: 0;
  }
  @media (max-width: 900px) {
    .ep {
      grid-template-columns: minmax(0, 1fr) auto auto;
    }
    .ep > input {
      grid-column: 1 / -1;
    }
  }
  @media (max-width: 480px) {
    .actions > :global(.btn) {
      flex: 1 1 100%;
    }
  }
</style>
