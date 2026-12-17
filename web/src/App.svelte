<script lang="ts">
  import Brand from './components/Brand.svelte';
  import Confirm from './components/Confirm.svelte';
  import Icon, { type IconName } from './components/Icon.svelte';
  import LogDialog from './components/LogDialog.svelte';
  import SourceBanner from './components/SourceBanner.svelte';
  import { SOURCE_LABEL } from './lib/labels.ts';
  import { time } from './lib/format.ts';
  import { applyScheme, auth, loadMe, logout, loadThemes, refresh, route, scheme, status, type SchemeChoice, type View } from './lib/state.svelte.ts';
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
  const NAV: { view: View; label: string; href: string; icon: IconName }[] = [
    { view: 'overview', label: 'Übersicht', href: '#/', icon: 'gauge' },
    { view: 'history', label: 'Historie', href: '#/history', icon: 'clock' },
    { view: 'guests', label: 'Gäste', href: '#/guests', icon: 'box' },
    { view: 'orphans', label: 'Verwaist', href: '#/orphans', icon: 'unknown' },
  ];
  const SCHEMES: { id: SchemeChoice; label: string; icon: 'monitor' | 'sun' | 'moon' }[] = [
    { id: 'system', label: 'Wie das System', icon: 'monitor' },
    { id: 'light', label: 'Hell', icon: 'sun' },
    { id: 'dark', label: 'Dunkel', icon: 'moon' },
  ];
  const nextScheme = $derived(SCHEMES[(SCHEMES.findIndex((t) => t.id === scheme.choice) + 1) % SCHEMES.length]!);
  const current = $derived(SCHEMES.find((t) => t.id === scheme.choice)!);
  const orphans = $derived(status.data?.counts.orphans ?? 0);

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
    <nav class="main-nav" aria-label="Hauptnavigation">
      {#each NAV as n (n.view)}
        <a href={n.href} aria-current={route.view === n.view ? 'page' : undefined}>
          {n.label}
          {#if n.view === 'orphans' && orphans > 0}<span class="count">{orphans}</span>{/if}
        </a>
      {/each}
    </nav>
    <div class="tools">
      {#if status.data?.mock}<span class="chip mock" title="Entwicklungsmodus ohne Live-Zugriff">Mock-Daten</span>{/if}
      <button
        class="btn ghost icon"
        onclick={() => applyScheme(nextScheme.id)}
        title="Hell/Dunkel: {current.label}. Wechseln zu: {nextScheme.label}"
        aria-label="Hell/Dunkel: {current.label}. Wechseln zu: {nextScheme.label}"
      >
        <Icon name={current.icon} />
      </button>
      <a
        class="btn ghost icon"
        href={auth.me?.admin ? '#/settings' : '#/settings?s=appearance'}
        aria-current={route.view === 'settings' ? 'page' : undefined}
        title="Einstellungen"
        aria-label="Einstellungen"
      >
        <Icon name="settings" />
      </a>
      {#if auth.me?.required && auth.me.user}
        <button class="btn ghost icon" onclick={() => void logout()} title="Abmelden ({auth.me.user})" aria-label="Abmelden ({auth.me.user})">
          <Icon name="logout" />
        </button>
      {/if}
    </div>
  </div>
</header>

<!-- phones: tab bar at the bottom (HIG), the top navigation is hidden there -->
<nav class="tabbar" aria-label="Hauptnavigation">
  {#each NAV as n (n.view)}
    <a href={n.href} aria-current={route.view === n.view ? 'page' : undefined}>
      <span class="tab-icon">
        <Icon name={n.icon} size={22} />
        {#if n.view === 'orphans' && orphans > 0}<span class="count">{orphans}</span>{/if}
      </span>
      <span class="tab-label">{n.label}</span>
    </a>
  {/each}
</nav>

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
<Confirm />
{/if}

<style>
  .skip {
    position: absolute;
    left: -9999px;
  }
  .skip:focus {
    left: 16px;
    top: 8px;
    z-index: 10;
    background: var(--surface);
    padding: 10px 14px;
  }
  .top {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    margin-bottom: 20px;
    padding-top: env(safe-area-inset-top);
  }
  .top-inner {
    display: flex;
    align-items: center;
    gap: 8px 24px;
    min-height: 60px;
  }
  .main-nav {
    display: flex;
    gap: 4px;
    flex: 1;
    flex-wrap: wrap;
    min-width: 0;
  }
  .main-nav a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 60px;
    padding: 0 10px;
    text-decoration: none;
    color: var(--text-muted);
    border-bottom: 2px solid transparent;
    font-weight: 500;
  }
  .main-nav a:hover {
    color: var(--text);
  }
  .main-nav a[aria-current='page'] {
    color: var(--text);
    border-bottom-color: var(--accent-strong);
  }
  .count {
    font-size: var(--fs-caption);
    line-height: 1.4;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0 6px;
    color: var(--text);
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
  }
  .tools a[aria-current='page'] {
    color: var(--accent-strong);
  }
  .mock {
    border-style: dashed;
  }
  .tabbar {
    display: none;
  }
  main {
    min-height: 60vh;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 20px;
    padding-top: 20px;
    padding-bottom: max(28px, env(safe-area-inset-bottom));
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
  @media (max-width: 640px) {
    .top-inner {
      gap: 8px;
    }
    .main-nav,
    .mock {
      display: none;
    }
    .tools {
      flex: none;
    }
    .tabbar {
      display: flex;
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 5;
      background: var(--surface);
      border-top: 1px solid var(--border);
      padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    }
    .tabbar a {
      flex: 1 1 0;
      min-width: 0;
      min-height: var(--tabbar-h);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      text-decoration: none;
      color: var(--text-muted);
    }
    .tabbar a[aria-current='page'] {
      color: var(--accent-strong);
    }
    .tab-icon {
      position: relative;
      display: inline-flex;
    }
    .tab-icon .count {
      position: absolute;
      top: -6px;
      left: 14px;
    }
    .tab-label {
      font-size: var(--fs-caption);
      font-weight: 500;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .foot {
      padding-bottom: calc(var(--tabbar-h) + 20px + env(safe-area-inset-bottom));
    }
  }
</style>
