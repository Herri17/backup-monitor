<script lang="ts">
  import Brand from './components/Brand.svelte';
  import Icon from './components/Icon.svelte';
  import LogDialog from './components/LogDialog.svelte';
  import SourceBanner from './components/SourceBanner.svelte';
  import { SOURCE_LABEL } from './lib/labels.ts';
  import { time } from './lib/format.ts';
  import {
    activeDesign,
    applyDesign,
    applyScheme,
    auth,
    design,
    loadMe,
    logout,
    loadThemes,
    refresh,
    route,
    scheme,
    status,
    type SchemeChoice,
    type View,
  } from './lib/state.svelte.ts';
  import Guests from './views/Guests.svelte';
  import Login from './views/Login.svelte';
  import History from './views/History.svelte';
  import Orphans from './views/Orphans.svelte';
  import Overview from './views/Overview.svelte';
  import Settings from './views/Settings.svelte';
  import Setup from './views/Setup.svelte';

  void loadThemes();
  void loadMe();

  const showSetup = $derived(auth.me?.mode === 'setup');
  const showApp = $derived(auth.me !== undefined && auth.me.authenticated && !showSetup);
  const showLogin = $derived(auth.me !== undefined && !auth.me.authenticated && !showSetup);
  // Start polling once the API may be used (again).
  let polling = false;
  $effect(() => {
    if (showApp && !polling) {
      polling = true;
      void refresh();
    }
  });
  const NAV: { view: View; label: string; href: string }[] = [
    { view: 'overview', label: 'Übersicht', href: '#/' },
    { view: 'history', label: 'Historie', href: '#/history' },
    { view: 'guests', label: 'Gäste', href: '#/guests' },
    { view: 'orphans', label: 'Verwaist', href: '#/orphans' },
  ];
  const SCHEMES: { id: SchemeChoice; label: string; icon: 'monitor' | 'sun' | 'moon' }[] = [
    { id: 'system', label: 'Wie das System', icon: 'monitor' },
    { id: 'light', label: 'Hell', icon: 'sun' },
    { id: 'dark', label: 'Dunkel', icon: 'moon' },
  ];
  const nextScheme = $derived(SCHEMES[(SCHEMES.findIndex((t) => t.id === scheme.choice) + 1) % SCHEMES.length]!);
  const current = $derived(SCHEMES.find((t) => t.id === scheme.choice)!);

  const TITLES: Record<View, string> = { overview: 'Übersicht', history: 'Historie', guests: 'Gäste', orphans: 'Verwaist', settings: 'Einstellungen' };
  $effect(() => {
    document.title = `${TITLES[route.view]} · PBS Monitor`;
  });
</script>

{#if showSetup}
  <Setup />
{:else if showLogin}
  <Login />
{:else if showApp}
<a class="skip" href="#main">Zum Inhalt</a>
<header class="top">
  <div class="wrap top-inner">
    <Brand />
    <nav aria-label="Hauptnavigation">
      {#each NAV as n (n.view)}
        <a href={n.href} aria-current={route.view === n.view ? 'page' : undefined}>
          {n.label}
          {#if n.view === 'orphans' && (status.data?.counts.orphans ?? 0) > 0}<span class="count">{status.data?.counts.orphans}</span>{/if}
        </a>
      {/each}
    </nav>
    <div class="tools">
      {#if status.data?.mock}<span class="chip mock" title="Entwicklungsmodus ohne Live-Zugriff">Mock-Daten</span>{/if}
      {#if design.themes.length > 1}
        <label class="design">
          <span class="sr-only">Design</span>
          <select title="Design" value={activeDesign()} onchange={(e) => applyDesign(e.currentTarget.value)}>
            {#each design.themes as t (t.id)}
              <option value={t.id}>{t.label}{t.id === design.defaultId ? ' (Standard)' : ''}</option>
            {/each}
          </select>
        </label>
      {/if}
      <button
        class="btn ghost"
        onclick={() => applyScheme(nextScheme.id)}
        title="Darstellung: {current.label}. Wechseln zu: {nextScheme.label}"
        aria-label="Darstellung: {current.label}. Wechseln zu: {nextScheme.label}"
      >
        <Icon name={current.icon} />
      </button>
      {#if auth.me?.admin}
        <a class="btn ghost" href="#/settings" aria-current={route.view === 'settings' ? 'page' : undefined} title="Einstellungen" aria-label="Einstellungen">
          <Icon name="settings" />
        </a>
      {:else if auth.me?.user}
        <a class="btn ghost" href="#/settings?s=account" title="Mein Konto ({auth.me.user})" aria-label="Mein Konto ({auth.me.user})">
          <Icon name="user" />
        </a>
      {/if}
      {#if auth.me?.required && auth.me.user}
        <button class="btn ghost" onclick={() => void logout()} title="Abmelden ({auth.me.user})" aria-label="Abmelden ({auth.me.user})">
          <Icon name="logout" />
        </button>
      {/if}
    </div>
  </div>
</header>

<main id="main" class="wrap">
  <SourceBanner />
  {#if route.view === 'overview'}
    <Overview />
  {:else if route.view === 'history'}
    <History />
  {:else if route.view === 'guests'}
    <Guests />
  {:else if route.view === 'settings'}
    <Settings />
  {:else}
    <Orphans />
  {/if}
</main>

<footer class="wrap foot small muted">
  {#each status.data?.sources ?? [] as s (s.source + s.instance)}
    <span class="src src-{s.state}" title={s.endpoint}>
      <span class="dot" aria-hidden="true"></span>
      {s.label}{s.version ? ` ${s.version}` : ''}: {SOURCE_LABEL[s.state]}
    </span>
  {/each}
  {#if status.data}<span>Stand {time(status.data.generatedAt)}</span>{/if}
  {#if status.data?.user}<span>Angemeldet als {status.data.user}</span>{/if}
  {#if status.data?.footerText}<span>{status.data.footerText}</span>{/if}
</footer>

<LogDialog />
{/if}

<style>
  :global(.wrap) {
    max-width: 1280px;
    margin: 0 auto;
    padding: 0 16px;
  }
  .skip {
    position: absolute;
    left: -9999px;
  }
  .skip:focus {
    left: 16px;
    top: 8px;
    z-index: 10;
    background: var(--surface);
    padding: 6px 10px;
  }
  .top {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    margin-bottom: 20px;
  }
  .top-inner {
    display: flex;
    align-items: center;
    gap: 8px 24px;
    min-height: 60px;
    flex-wrap: wrap;
  }
  nav {
    display: flex;
    gap: 4px;
    flex: 1;
    flex-wrap: wrap;
  }
  nav a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 18px 10px 16px;
    text-decoration: none;
    color: var(--text-muted);
    border-bottom: 2px solid transparent;
    font-weight: 500;
  }
  nav a:hover {
    color: var(--text);
  }
  nav a[aria-current='page'] {
    color: var(--text);
    border-bottom-color: var(--accent-strong);
  }
  .count {
    font-size: 0.75rem;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0 6px;
    color: var(--text);
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mock {
    border-style: dashed;
  }
  .design select {
    min-height: 32px;
    padding: 3px 8px;
    font-size: 0.875rem;
  }
  main {
    min-height: 60vh;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 20px;
    padding-top: 20px;
    padding-bottom: 28px;
    border-top: 1px solid var(--border);
    margin-top: 24px;
  }
  .src {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--unknown);
  }
  .src-ok .dot {
    background: var(--ok);
  }
  .src-stale .dot {
    background: var(--warn);
  }
  .src-down .dot {
    background: var(--err);
  }
  @media (max-width: 760px) {
    .top-inner {
      padding-top: 10px;
    }
    nav {
      order: 3;
      flex-basis: 100%;
      margin: 0 -10px;
    }
    nav a {
      padding: 10px 10px 10px;
    }
    .tools {
      margin-left: auto;
    }
  }
</style>
