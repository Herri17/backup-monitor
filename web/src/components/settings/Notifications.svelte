<script lang="ts">
  // Notification channels (Telegram, e-mail, webhook), rules and message texts.
  import {
    CHANNEL_FIELDS,
    CHANNEL_TYPES,
    NOTIFY_EVENTS,
    PLACEHOLDERS,
    TEMPLATE_KEYS,
    DEFAULT_TEMPLATES,
    type ChannelType,
    type NotifyChannelInput,
    type NotifyChannelView,
    type NotifyEvent,
    type NotifySettingsUpdate,
    type NotifySettingsView,
    type NotifyTestResult,
    type TemplateKey,
  } from '../../../../shared/notify.ts';
  import { JOB_KINDS, type JobKind } from '../../../../shared/types.ts';
  import { getJson, sendJson } from '../../lib/api.ts';
  import { confirmAction } from '../../lib/confirm.svelte.ts';
  import { dateTime } from '../../lib/format.svelte.ts';
  import { docUrl } from '../../lib/docs.ts';
  import Icon, { type IconName } from '../Icon.svelte';

  let { section, disabled = false }: { section: 'channels' | 'rules' | 'texts'; disabled?: boolean } = $props();

  let view = $state<NotifySettingsView | undefined>();
  let error = $state<string | undefined>();
  let busy = $state(false);

  async function load(): Promise<void> {
    try {
      view = await getJson<NotifySettingsView>('/api/notifications');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  void load();

  async function save(u: NotifySettingsUpdate): Promise<void> {
    view = await sendJson<NotifySettingsView>('PUT', '/api/notifications', u);
  }

  const ICON: Record<ChannelType, IconName> = { telegram: 'send', email: 'mail', webhook: 'link' };
  const KIND_LABEL: Record<JobKind, string> = { backup: 'Backup', gc: 'Garbage Collection', prune: 'Prune', verify: 'Verify', sync: 'Sync' };
  const typeLabel = (t: ChannelType) => CHANNEL_TYPES.find((x) => x.id === t)?.label ?? t;

  // ---- channels ----

  interface Draft {
    id?: string;
    name: string;
    type: ChannelType;
    enabled: boolean;
    events: NotifyEvent[];
    includeLog: boolean;
    logLines: number;
    config: Record<string, string>;
    secrets: Record<string, string>;
    secretsSet: string[];
    /** Secrets the user removes. */
    remove: Record<string, boolean>;
  }
  let draft = $state<Draft | undefined>();
  let formError = $state<string | undefined>();
  let testResult = $state<NotifyTestResult | undefined>();
  let rowTest = $state<Record<string, NotifyTestResult | 'busy'>>({});

  function defaults(type: ChannelType): Record<string, string> {
    const c: Record<string, string> = {};
    for (const f of CHANNEL_FIELDS[type]) if (f.default !== undefined && f.kind !== 'secret') c[f.key] = f.default;
    return c;
  }

  function edit(c?: NotifyChannelView): void {
    formError = undefined;
    testResult = undefined;
    draft = c
      ? { id: c.id, name: c.name, type: c.type, enabled: c.enabled, events: [...c.events], includeLog: c.includeLog, logLines: c.logLines, config: { ...defaults(c.type), ...c.config }, secrets: {}, secretsSet: c.secretsSet, remove: {} }
      : { name: '', type: 'telegram', enabled: true, events: ['failed', 'stale', 'source'], includeLog: true, logLines: 30, config: defaults('telegram'), secrets: {}, secretsSet: [], remove: {} };
  }

  function setType(t: ChannelType): void {
    if (!draft) return;
    draft.type = t;
    draft.config = defaults(t);
    draft.secrets = {};
  }

  const visibleFields = $derived(draft ? CHANNEL_FIELDS[draft.type].filter((f) => !f.presets || f.presets.includes((draft!.config.preset ?? 'custom') as never)) : []);

  function input(d: Draft): NotifyChannelInput {
    const secrets: Record<string, string> = {};
    for (const [k, v] of Object.entries(d.secrets)) if (v) secrets[k] = v;
    for (const [k, r] of Object.entries(d.remove)) if (r) secrets[k] = '';
    return {
      ...(d.id ? { id: d.id } : {}),
      name: d.name,
      type: d.type,
      enabled: d.enabled,
      events: d.events,
      includeLog: d.includeLog,
      logLines: Number(d.logLines) || 30,
      config: d.config,
      secrets,
    };
  }

  const keep = (c: NotifyChannelView): NotifyChannelInput => ({ id: c.id, name: c.name, type: c.type, enabled: c.enabled, events: c.events, includeLog: c.includeLog, logLines: c.logLines, config: c.config, secrets: {} });

  async function saveChannel(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!draft || !view) return;
    busy = true;
    formError = undefined;
    try {
      const mine = input(draft);
      const list = draft.id ? view.channels.map((c) => (c.id === draft!.id ? mine : keep(c))) : [...view.channels.map(keep), mine];
      await save({ channels: list });
      draft = undefined;
    } catch (err) {
      formError = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function removeChannel(c: NotifyChannelView): Promise<void> {
    if (!view || !(await confirmAction(`Kanal „${c.name}“ löschen?`, 'Löschen', { danger: true }))) return;
    busy = true;
    error = undefined;
    try {
      await save({ channels: view.channels.filter((x) => x.id !== c.id).map(keep) });
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function testDraft(): Promise<void> {
    if (!draft) return;
    busy = true;
    testResult = undefined;
    try {
      testResult = await sendJson<NotifyTestResult>('POST', '/api/notifications/test', { channel: input(draft) });
    } catch (err) {
      testResult = { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      busy = false;
    }
  }

  async function testSaved(c: NotifyChannelView): Promise<void> {
    rowTest[c.id] = 'busy';
    try {
      rowTest[c.id] = await sendJson<NotifyTestResult>('POST', '/api/notifications/test', { id: c.id });
    } catch (err) {
      rowTest[c.id] = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    void load();
  }

  function toggle<T>(list: T[], v: T, on: boolean): T[] {
    return on ? [...new Set([...list, v])] : list.filter((x) => x !== v);
  }

  const eventsText = (c: NotifyChannelView) => NOTIFY_EVENTS.filter((e) => c.events.includes(e.id)).map((e) => e.label).join(', ') || 'keine Ereignisse';

  // ---- rules ----

  let rules = $state<{ summaryTime: string; warnings: boolean; resolved: boolean; kinds: JobKind[] } | undefined>();
  let rulesMsg = $state<{ ok: boolean; text: string } | undefined>();
  $effect(() => {
    if (view) rules = { summaryTime: view.summaryTime, warnings: view.warnings, resolved: view.resolved, kinds: [...view.kinds] };
  });

  async function saveRules(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!rules) return;
    busy = true;
    rulesMsg = undefined;
    try {
      await save({ ...rules });
      rulesMsg = { ok: true, text: 'Übernommen' };
    } catch (err) {
      rulesMsg = { ok: false, text: err instanceof Error ? err.message : String(err) };
    } finally {
      busy = false;
    }
  }

  // ---- texts ----

  let tplKey = $state<TemplateKey>('failed');
  let tpl = $state<{ title: string; body: string }>({ title: '', body: '' });
  let tplMsg = $state<{ ok: boolean; text: string } | undefined>();
  $effect(() => {
    if (view) tpl = { ...view.templates[tplKey] };
  });
  const isDefault = $derived(tpl.title === DEFAULT_TEMPLATES[tplKey].title && tpl.body === DEFAULT_TEMPLATES[tplKey].body);

  async function saveTemplate(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    busy = true;
    tplMsg = undefined;
    try {
      await save({ templates: { [tplKey]: { ...tpl } } });
      tplMsg = { ok: true, text: 'Übernommen' };
    } catch (err) {
      tplMsg = { ok: false, text: err instanceof Error ? err.message : String(err) };
    } finally {
      busy = false;
    }
  }
</script>

{#if error}<p class="msg-err" role="alert">{error}</p>{/if}
{#if !view}
  {#if !error}<p class="muted">Wird geladen …</p>{/if}
{:else if section === 'channels'}
  <div class="stack">
    {#if view.channels.length === 0 && !draft}
      <p class="muted">Noch keine Kanäle.</p>
    {:else if view.channels.length}
      <ul class="rows">
        {#each view.channels as c (c.id)}
          {#if draft?.id === c.id}
            <li>{@render form()}</li>
          {:else}
            <li>
              <div class="row-main">
                <div class="row-title">
                  <Icon name={ICON[c.type]} />
                  <strong>{c.name}</strong>
                  {#if !c.enabled}<span class="chip small">aus</span>{/if}
                </div>
                <span class="small muted">{typeLabel(c.type)}{c.type === 'webhook' && c.config.preset && c.config.preset !== 'custom' ? ` (${c.config.preset})` : ''} · {eventsText(c)}</span>
                {#if rowTest[c.id] && rowTest[c.id] !== 'busy'}
                  {@const r = rowTest[c.id] as NotifyTestResult}
                  <span class="small" class:msg-ok={r.ok} class:msg-err={!r.ok}><Icon name={r.ok ? 'ok' : 'error'} size={14} /> {r.ok ? 'Testnachricht gesendet' : r.error}</span>
                {:else if c.status?.lastError && (c.status.lastErrorAt ?? 0) > (c.status.lastOk ?? 0)}
                  <span class="small msg-err"><Icon name="error" size={14} /> {dateTime(c.status.lastErrorAt)}: {c.status.lastError}</span>
                {:else if c.status?.lastOk}
                  <span class="small muted">Zuletzt gesendet {dateTime(c.status.lastOk)}</span>
                {/if}
              </div>
              <div class="row-actions">
                <button class="btn icon" disabled={disabled || busy || rowTest[c.id] === 'busy'} onclick={() => testSaved(c)} aria-label="Testnachricht an {c.name}" title="Testnachricht senden"><Icon name={rowTest[c.id] === 'busy' ? 'running' : 'send'} /></button>
                <button class="btn icon" disabled={disabled || busy || Boolean(draft)} onclick={() => edit(c)} aria-label="{c.name} bearbeiten" title="Bearbeiten"><Icon name="edit" /></button>
                <button class="btn danger icon" disabled={disabled || busy || Boolean(draft)} onclick={() => removeChannel(c)} aria-label="{c.name} löschen" title="Löschen"><Icon name="trash" /></button>
              </div>
            </li>
          {/if}
        {/each}
      </ul>
    {/if}
    {#if draft && !draft.id}{@render form()}{/if}
    {#if !draft}
      <div><button class="btn" disabled={disabled || !view.writable} onclick={() => edit()}><Icon name="plus" /> Kanal hinzufügen</button></div>
    {/if}
  </div>
{:else if section === 'rules' && rules}
  <form class="stack" onsubmit={saveRules}>
    <fieldset class="field">
      <legend class="label">„Job fehlgeschlagen“ für</legend>
      <div class="checks">
        {#each JOB_KINDS as k (k)}
          <label><input type="checkbox" checked={rules.kinds.includes(k)} onchange={(e) => (rules!.kinds = toggle(rules!.kinds, k, e.currentTarget.checked))} /> <span>{KIND_LABEL[k]}</span></label>
        {/each}
      </div>
    </fieldset>
    <label><input type="checkbox" bind:checked={rules.warnings} /> <span>Auch bei Warnungen melden</span></label>
    <label><input type="checkbox" bind:checked={rules.resolved} /> <span>Entwarnung senden, wenn ein Problem behoben ist</span></label>
    <label class="field time">
      <span class="label">Tägliche Zusammenfassung um</span>
      <input type="time" required bind:value={rules.summaryTime} />
    </label>
    <p class="hint">Jedes Problem wird einmal gemeldet, nicht wiederholt. Offene Probleme stehen in der Zusammenfassung.</p>
    <div class="controls">
      <button class="btn primary" type="submit" disabled={disabled || busy || !view.writable}>Speichern</button>
      {#if rulesMsg}<span class="small" class:msg-ok={rulesMsg.ok} class:msg-err={!rulesMsg.ok} role="status">{rulesMsg.text}</span>{/if}
    </div>
  </form>
{:else if section === 'texts'}
  <form class="stack" onsubmit={saveTemplate}>
    <label class="field">
      <span class="label">Meldung</span>
      <select bind:value={tplKey} onchange={() => (tplMsg = undefined)}>
        {#each TEMPLATE_KEYS as t (t.id)}<option value={t.id}>{t.label}{view.customTemplates.includes(t.id) ? ' (angepasst)' : ''}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span class="label">Titel</span>
      <input type="text" required maxlength="300" bind:value={tpl.title} />
    </label>
    <label class="field">
      <span class="label">Text</span>
      <textarea rows="7" maxlength="4000" bind:value={tpl.body}></textarea>
      <span class="hint">Zeilen, deren Platzhalter alle leer sind, fallen weg.</span>
    </label>
    <details>
      <summary>Platzhalter</summary>
      <dl class="ph">
        {#each PLACEHOLDERS[tplKey] as ph (ph.name)}
          <dt class="mono">{`{{${ph.name}}}`}</dt>
          <dd>{ph.text}</dd>
        {/each}
      </dl>
    </details>
    <div class="controls">
      <button class="btn primary" type="submit" disabled={disabled || busy || !view.writable}>Speichern</button>
      <button class="btn" type="button" disabled={isDefault} onclick={() => (tpl = { ...DEFAULT_TEMPLATES[tplKey] })}>Standardtext</button>
      {#if tplMsg}<span class="small" class:msg-ok={tplMsg.ok} class:msg-err={!tplMsg.ok} role="status">{tplMsg.text}</span>{/if}
    </div>
  </form>
{/if}

{#snippet form()}
  {#if draft}
    <form class="edit" onsubmit={saveChannel}>
      <div class="grid">
        <label class="field">
          <span class="label">Name</span>
          <input type="text" required maxlength="60" placeholder="Telegram Michi" bind:value={draft.name} />
        </label>
        <label class="field">
          <span class="label">Art</span>
          <select value={draft.type} disabled={Boolean(draft.id)} onchange={(e) => setType(e.currentTarget.value as ChannelType)}>
            {#each CHANNEL_TYPES as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
          </select>
        </label>
      </div>

      <div class="grid">
        {#each visibleFields as f (f.key)}
          <div class="field" class:wide={f.kind === 'textarea'}>
            <label class="label" for="ch-{f.key}">{f.label}{f.required ? '' : ' (optional)'}</label>
            {#if f.kind === 'secret'}
              {#if draft.secretsSet.includes(f.key) && !draft.remove[f.key] && draft.secrets[f.key] === undefined}
                <div class="controls">
                  <span class="small muted secret">•••••••• gespeichert</span>
                  <button type="button" class="btn" onclick={() => (draft!.secrets[f.key] = '')}>Ersetzen</button>
                  {#if !f.required}<button type="button" class="btn danger" onclick={() => (draft!.remove[f.key] = true)}>Entfernen</button>{/if}
                </div>
              {:else if draft.remove[f.key]}
                <div class="controls">
                  <span class="small muted secret">Wird entfernt</span>
                  <button type="button" class="btn" onclick={() => (draft!.remove[f.key] = false)}>Doch behalten</button>
                </div>
              {:else if f.key === 'headers'}
                <textarea id="ch-{f.key}" rows="3" placeholder={f.placeholder} bind:value={draft.secrets[f.key]}></textarea>
              {:else}
                <input id="ch-{f.key}" type="password" autocomplete="new-password" required={f.required && !draft.secretsSet.includes(f.key)} placeholder={f.placeholder} bind:value={draft.secrets[f.key]} />
              {/if}
            {:else if f.kind === 'select'}
              <select id="ch-{f.key}" bind:value={draft.config[f.key]}>
                {#each f.options ?? [] as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
              </select>
            {:else if f.kind === 'textarea'}
              <textarea id="ch-{f.key}" rows="7" bind:value={draft.config[f.key]}></textarea>
            {:else}
              <input id="ch-{f.key}" type="text" inputmode={f.kind === 'number' ? 'numeric' : undefined} required={f.required} placeholder={f.placeholder ?? f.default ?? ''} bind:value={draft.config[f.key]} />
            {/if}
            {#if f.help}<span class="hint">{f.help}</span>{/if}
          </div>
        {/each}
      </div>

      <fieldset class="field">
        <div class="label-row">
          <legend class="label">Senden bei</legend>
        </div>
        <div class="checks">
          {#each NOTIFY_EVENTS as ev (ev.id)}
            <label title={ev.hint}><input type="checkbox" checked={draft.events.includes(ev.id)} onchange={(e) => (draft!.events = toggle(draft!.events, ev.id, e.currentTarget.checked))} /> <span>{ev.label}</span></label>
          {/each}
        </div>
      </fieldset>

      {#if draft.events.includes('failed')}
        <div class="grid">
          <label><input type="checkbox" bind:checked={draft.includeLog} /> <span>Log-Auszug anhängen</span></label>
          {#if draft.includeLog}
            <label class="field">
              <span class="label">Letzte</span>
              <span class="unit-input" style="--unit-w: 6ch">
                <input type="number" inputmode="numeric" min="5" max="200" bind:value={draft.logLines} />
                <span class="unit" aria-hidden="true">Zeilen</span>
              </span>
            </label>
          {/if}
        </div>
      {/if}
      <label><input type="checkbox" bind:checked={draft.enabled} /> <span>Kanal aktiv</span></label>

      {#if testResult}
        <p class="small" class:msg-ok={testResult.ok} class:msg-err={!testResult.ok} role="status">
          <Icon name={testResult.ok ? 'ok' : 'error'} size={14} />
          {testResult.ok ? 'Testnachricht gesendet.' : testResult.error}
        </p>
      {/if}
      {#if formError}<p class="msg-err small" role="alert">{formError}</p>{/if}
      <div class="controls">
        <button class="btn primary" type="submit" disabled={disabled || busy}>Speichern</button>
        <button class="btn" type="button" disabled={busy} onclick={testDraft}><Icon name="send" /> Test senden</button>
        <button class="btn ghost" type="button" disabled={busy} onclick={() => (draft = undefined)}>Abbrechen</button>
      </div>
      {#if draft.type === 'telegram'}
        <p class="hint">Bot über @BotFather anlegen, ihm einmal schreiben oder ihn in die Gruppe holen. <a href={docUrl('notifications.md#telegram')} target="_blank" rel="noopener noreferrer">Anleitung</a></p>
      {:else if draft.type === 'webhook' && draft.config.preset === 'homeassistant'}
        <p class="hint">In Home Assistant eine Automation mit Auslöser „Webhook“ anlegen. <a href={docUrl('notifications.md#home-assistant')} target="_blank" rel="noopener noreferrer">Anleitung</a></p>
      {/if}
    </form>
  {/if}
{/snippet}

<style>
  .stack {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 640px;
  }
  .edit {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 14px;
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    grid-column: 1 / -1;
    min-width: 0;
  }
  :global(.rows) > li:has(> .edit) {
    display: block;
    padding: 0;
  }
  :global(.rows) > li > .edit {
    border: none;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
    gap: 16px;
    align-items: start;
  }
  .wide {
    grid-column: 1 / -1;
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 6px;
  }
  .checks {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
    gap: 0 16px;
  }
  .secret {
    flex: 1 1 8rem;
  }
  .time input {
    max-width: 10rem;
  }
  .ph {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 6px 12px;
    margin: 8px 0 0;
    font-size: var(--fs-footnote);
  }
  .ph dd {
    margin: 0;
    color: var(--text-muted);
  }
  p {
    margin: 0;
  }
  @media (max-width: 480px) {
    .ph {
      grid-template-columns: minmax(0, 1fr);
      gap: 0;
    }
    .ph dd {
      margin-bottom: 6px;
    }
  }
</style>
