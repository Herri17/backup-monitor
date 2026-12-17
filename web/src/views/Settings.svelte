<script lang="ts">
  import type { InstanceInput, SettingsSection, SettingsUpdate, SettingsView } from '../../../shared/types.ts';
  import Icon, { type IconName } from '../components/Icon.svelte';
  import Account from '../components/settings/Account.svelte';
  import ApiTokens from '../components/settings/ApiTokens.svelte';
  import Notifications from '../components/settings/Notifications.svelte';
  import DocLink from '../components/DocLink.svelte';
  import Appearance from '../components/settings/Appearance.svelte';
  import FieldForm from '../components/settings/FieldForm.svelte';
  import Instances from '../components/settings/Instances.svelte';
  import Themes from '../components/settings/Themes.svelte';
  import Users from '../components/settings/Users.svelte';
  import { getJson, sendJson } from '../lib/api.ts';
  import { confirmAction, notice } from '../lib/confirm.svelte.ts';
  import { auth, loadMe, loadThemes, navigate, refresh, route } from '../lib/state.svelte.ts';

  type Section = 'proxmox' | 'access' | 'users' | 'notifications' | 'api' | 'display' | 'appearance' | 'themes' | 'advanced' | 'account';
  const SECTIONS: { id: Section; label: string; icon: IconName; admin: boolean }[] = [
    { id: 'proxmox', label: 'Proxmox', icon: 'server', admin: true },
    { id: 'access', label: 'Zugriff & Anmeldung', icon: 'shield', admin: true },
    { id: 'users', label: 'Benutzer', icon: 'user', admin: true },
    { id: 'notifications', label: 'Benachrichtigungen', icon: 'bell', admin: true },
    { id: 'api', label: 'API', icon: 'code', admin: true },
    { id: 'display', label: 'Anzeige & Bewertung', icon: 'monitor', admin: true },
    { id: 'appearance', label: 'Darstellung', icon: 'sun', admin: false },
    { id: 'themes', label: 'Eigene Designs', icon: 'palette', admin: true },
    { id: 'advanced', label: 'Erweitert', icon: 'sliders', admin: true },
    { id: 'account', label: 'Mein Konto', icon: 'key', admin: false },
  ];

  const isAdmin = $derived(auth.me?.admin === true);
  const visible = $derived(SECTIONS.filter((s) => isAdmin || !s.admin));
  const section = $derived.by((): Section => {
    const s = route.params.get('s') as Section | null;
    return visible.some((v) => v.id === s) ? s! : visible[0]!.id;
  });

  let view = $state<SettingsView | undefined>();
  let error = $state<string | undefined>();

  async function load(): Promise<void> {
    try {
      view = await getJson<SettingsView>('/api/settings');
      error = undefined;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  $effect(() => {
    if (isAdmin) void load();
  });

  /** Saves and adopts the new state; throws for the calling form. */
  async function save(update: SettingsUpdate): Promise<void> {
    view = await sendJson<SettingsView>('PUT', '/api/settings', update);
    // footer text, time zone, default design, login mode may have changed
    void loadThemes();
    void loadMe();
    void refresh();
  }

  const fieldsOf = (...s: SettingsSection[]) => (view?.fields ?? []).filter((f) => s.includes(f.section));
  const readOnly = $derived(!view?.writable);
  const callback = $derived.by(() => {
    const pub = view?.fields.find((f) => f.key === 'PUBLIC_URL')?.value;
    return `${(pub || location.origin).replace(/\/+$/, '')}/auth/oidc/callback`;
  });
  const MODE_TEXT: Record<string, string> = {
    login: 'Eigene Anmeldung (lokal und/oder OIDC).',
    proxy: 'Anmeldung beim Reverse Proxy, jeder dort ist Admin.',
    setup: 'Ersteinrichtung ausstehend.',
    open: 'Demo-Modus ohne Anmeldung.',
  };

  async function setLocalLogin(enabled: boolean): Promise<void> {
    if (
      !enabled &&
      auth.me?.method === 'local' &&
      !(await confirmAction('Lokale Anmeldung abschalten?', 'Abschalten und abmelden', { message: 'Du bist lokal angemeldet und wirst danach abgemeldet.' }))
    )
      return;
    try {
      await save({ localLoginEnabled: enabled });
      if (!enabled && auth.me?.method === 'local') location.reload();
    } catch (e) {
      void notice('Speichern fehlgeschlagen', e instanceof Error ? e.message : String(e));
    }
  }
</script>

{#snippet head(title: string, doc: string)}
  <div class="label-row">
    <h2>{title}</h2>
    <DocLink {doc} label="Hilfe zu „{title}“" />
  </div>
{/snippet}

<div class="settings">
  <nav class="side" aria-label="Einstellungen">
    <h1>Einstellungen</h1>
    {#each visible as s (s.id)}
      <a href="#/settings?s={s.id}" aria-current={section === s.id ? 'page' : undefined} onclick={(e) => (e.preventDefault(), navigate('settings', { s: s.id }))}>
        <Icon name={s.icon} />
        {s.label}
      </a>
    {/each}
  </nav>

  <div class="content">
    {#if isAdmin && view}
      {#if view.configError}
        <p class="banner err" role="alert">
          <Icon name="error" /> Die gespeicherten Einstellungen waren beim Start ungültig, der Monitor läuft nur mit den Umgebungsvariablen:
          {view.configError}. Bitte korrigieren und speichern.
        </p>
      {/if}
      {#if !view.writable}
        <p class="banner warn">
          <Icon name="warning" /> <span class="mono">{view.dataDir}</span> ist nicht beschreibbar: Einstellungen lassen sich nicht speichern. Volume für
          DATA_DIR einhängen (siehe README) oder weiter per Umgebungsvariablen konfigurieren.
        </p>
      {/if}
    {/if}
    {#if error}<p class="banner err" role="alert"><Icon name="error" /> {error}</p>{/if}

    {#if section === 'appearance'}
      <section class="card">
        {@render head('Darstellung', 'themes.md#auswahl')}
        <Appearance />
      </section>
    {:else if section === 'account'}
      <section class="card">
        <h2>Mein Konto</h2>
        <Account />
      </section>
    {:else if !view}
      {#if !error}<p class="muted">Wird geladen …</p>{/if}
    {:else if section === 'proxmox'}
      <section class="card">
        {@render head('Proxmox VE', 'settings.md#proxmox')}
        <p class="lead small muted">Cluster oder einzelne Hosts.</p>
        <Instances type="pve" list={view.instances.pve} locked={view.instances.pveLocked} disabled={readOnly} onsave={(l: InstanceInput[]) => save({ instances: { pve: l } })} />
      </section>
      <section class="card">
        {@render head('Proxmox Backup Server', 'settings.md#proxmox')}
        <Instances type="pbs" list={view.instances.pbs} locked={view.instances.pbsLocked} disabled={readOnly} onsave={(l: InstanceInput[]) => save({ instances: { pbs: l } })} />
      </section>
    {:else if section === 'access'}
      <section class="card">
        {@render head('Zugriff', 'settings.md#zugriff')}
        <p class="lead small muted">{MODE_TEXT[view.mode]} Deine IP: <span class="mono">{view.clientIp}</span>.</p>
        <FieldForm fields={fieldsOf('access')} disabled={readOnly} onsave={(values) => save({ values })} />
      </section>
      <section class="card">
        {@render head('OIDC (Single Sign-on)', 'auth.md#oidc')}
        <p class="lead small muted">Redirect-URI: <span class="mono">{callback}</span></p>
        <FieldForm fields={fieldsOf('oidc')} disabled={readOnly} onsave={(values) => save({ values })} />
      </section>
      <section class="card">
        {@render head('Lokale Anmeldung', 'auth.md#lokale-anmeldung-abschalten-und-wieder-einschalten')}
        <label>
          <input
            type="checkbox"
            checked={view.localLoginEnabled}
            disabled={readOnly || !view.oidcConfigured || view.users.length === 0}
            onchange={(e) => setLocalLogin(e.currentTarget.checked)}
          />
          <span>Anmeldung mit Benutzername und Passwort erlauben</span>
        </label>
        <p class="small muted">
          {#if !view.oidcConfigured}
            Lässt sich erst mit eingerichtetem OIDC abschalten, damit sich niemand aussperrt.
          {:else}
            Abgeschaltet gilt nur noch OIDC. Wieder einschalten: hier oder im Container mit
            <span class="mono">node server/cli.ts local-login enable</span>.
          {/if}
        </p>
      </section>
    {:else if section === 'users'}
      <section class="card">
        {@render head('Lokale Benutzer', 'auth.md#lokale-benutzer')}
        <p class="lead small muted">Admins dürfen auch die Einstellungen ändern, Leser nur ansehen.</p>
        <Users users={view.users} disabled={readOnly} onchange={(u) => (view!.users = u)} />
      </section>
    {:else if section === 'display'}
      <section class="card">
        {@render head('Anzeige', 'settings.md#anzeige')}
        <FieldForm fields={fieldsOf('display')} disabled={readOnly} onsave={(values) => save({ values })} />
      </section>
      <section class="card">
        {@render head('Bewertung', 'settings.md#bewertung')}
        <FieldForm fields={fieldsOf('evaluation')} disabled={readOnly} onsave={(values) => save({ values })} />
      </section>
    {:else if section === 'notifications'}
      <section class="card">
        {@render head('Kanäle', 'notifications.md#kanäle')}
        <p class="lead small muted">Telegram, E-Mail oder Webhook. Pro Kanal wählbar, wofür er Meldungen bekommt.</p>
        <Notifications section="channels" disabled={readOnly} />
      </section>
      <section class="card">
        {@render head('Regeln', 'notifications.md#regeln')}
        <Notifications section="rules" disabled={readOnly} />
      </section>
      <section class="card">
        {@render head('Texte', 'notifications.md#texte-und-platzhalter')}
        <Notifications section="texts" disabled={readOnly} />
      </section>
    {:else if section === 'api'}
      <section class="card">
        {@render head('API-Tokens', 'api.md#tokens')}
        <p class="lead small muted">Für Dashboards, Skripte und Prometheus: <span class="mono">Authorization: Bearer …</span></p>
        <ApiTokens disabled={readOnly} />
      </section>
      <section class="card">
        {@render head('Schnittstellen', 'api.md')}
        <dl class="endpoints">
          <dt>REST-API</dt>
          <dd class="mono">{location.origin}/api/v1/</dd>
          <dt>Ampel für Dashboards</dt>
          <dd class="mono">{location.origin}/api/v1/summary</dd>
          <dt>Prometheus</dt>
          <dd class="mono">{location.origin}/metrics</dd>
          <dt>OpenAPI</dt>
          <dd class="mono">{location.origin}/api/v1/openapi.json</dd>
        </dl>
        {#if view.mode === 'proxy'}
          <p class="small muted">Mit Token geht der Zugriff auch direkt auf den Container, ohne den Reverse Proxy.</p>
        {/if}
      </section>
    {:else if section === 'themes'}
      <section class="card">
        {@render head('Eigene Designs', 'themes.md')}
        <Themes
          themes={view.themes}
          defaultId={view.fields.find((f) => f.key === 'THEME')?.value || 'neutral'}
          disabled={readOnly}
          onchange={(t) => ((view!.themes = t), void loadThemes())}
        />
      </section>
    {:else if section === 'advanced'}
      <section class="card">
        {@render head('Abfrage und Technik', 'settings.md#erweitert')}
        <p class="lead small muted">Nur bei Bedarf ändern.</p>
        <FieldForm fields={fieldsOf('advanced')} disabled={readOnly} onsave={(values) => save({ values })} />
      </section>
    {/if}
  </div>
</div>

<style>
  .settings {
    display: grid;
    grid-template-columns: minmax(0, 240px) minmax(0, 1fr);
    gap: 24px;
    align-items: start;
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: 2px;
    position: sticky;
    top: 12px;
    min-width: 0;
  }
  .side h1 {
    margin: 0 0 10px;
  }
  .side a {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--control-h);
    padding: 0 12px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    text-decoration: none;
  }
  .side a:hover {
    color: var(--text);
    background: var(--surface-2);
  }
  .side a[aria-current='page'] {
    color: var(--text);
    background: var(--surface);
    border-color: var(--border);
    font-weight: 600;
  }
  .content {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }
  section {
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .lead {
    margin: -6px 0 0;
  }
  section h2 {
    margin: 0;
  }
  .endpoints {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 8px 16px;
    margin: 0;
  }
  .endpoints dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  @media (max-width: 480px) {
    .endpoints {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
    }
    .endpoints dd {
      margin-bottom: 8px;
    }
  }
  p {
    margin: 0;
  }
  @media (max-width: 760px) {
    .settings {
      grid-template-columns: minmax(0, 1fr);
      gap: 16px;
    }
    .side {
      position: static;
      flex-direction: row;
      overflow-x: auto;
      scrollbar-width: none;
      margin: 0 calc(-1 * var(--gutter));
      padding: 0 var(--gutter) 4px;
      flex-wrap: nowrap;
    }
    .side h1 {
      display: none;
    }
    .side a {
      flex: none;
      white-space: nowrap;
    }
    section {
      padding: 16px;
    }
  }
</style>
