<script lang="ts" module>
  // 24×24 stroke icons, drawn for this app.
  const PATHS = {
    ok: 'M20 6 9 17l-5-5',
    warning: 'M12 3 2 20h20L12 3Zm0 6v5m0 3.5v.01',
    error: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-3.5 6.5 7 7m0-7-7 7',
    running: 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6',
    unknown: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-2.6 7.2a2.7 2.7 0 1 1 3.9 2.4c-.8.4-1.3 1-1.3 1.9v.5m0 3v.01',
    clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 5v5l3 2',
    log: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6M8 13h8M8 17h5',
    shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z',
    lock: 'M6 11h12v10H6V11Zm2 0V7a4 4 0 0 1 8 0v4',
    copy: 'M9 9h11v11H9V9Zm-4 6H4V4h11v1',
    chevron: 'm9 6 6 6-6 6',
    back: 'm15 6-6 6 6 6',
    sun: 'M12 4V2m0 20v-2m8-8h2M2 12h2m13.66-5.66 1.41-1.41M4.93 19.07l1.41-1.41m0-11.32L4.93 4.93m14.14 14.14-1.41-1.41M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z',
    moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z',
    monitor: 'M3 4h18v12H3V4Zm5 16h8m-4-4v4',
    search: 'm21 21-4.3-4.3M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z',
    close: 'M18 6 6 18M6 6l12 12',
    refresh: 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6',
    note: 'M4 4h16v12H8l-4 4V4Z',
    server: 'M3 4h18v6H3V4Zm0 10h18v6H3v-6Zm4-7h.01M7 17h.01',
    calendar: 'M4 5h16v16H4V5Zm0 5h16M8 3v4m8-4v4',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9a8 8 0 0 1 16 0',
    logout: 'M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4m-4 4h11',
    settings: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1M15 4v4M9 10v4M17 16v4',
    plus: 'M12 5v14M5 12h14',
    trash: 'M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3',
    upload: 'M12 16V4m-5 5 5-5 5 5M4 20h16',
    key: 'M15 3a6 6 0 1 1-5.2 9L3 18.8V21h3v-2h2v-2h2l1.8-1.8A6 6 0 0 1 15 3Zm1.5 4.5h.01',
    edit: 'M4 20h4L19 9l-4-4L4 16v4Zm10-14 4 4',
    palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.5-.9 1-1.8-.5-.9 0-2.2 1.2-2.2H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10Zm-4.5 9h.01M9 7.5h.01M14 7h.01M17 11h.01',
    sliders: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1M15 4v4M9 10v4M17 16v4',
    box: 'M21 8 12 3 3 8v8l9 5 9-5V8Zm-9 5L3 8m9 5 9-5m-9 5v8',
    help: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-2.6 7.2a2.7 2.7 0 1 1 3.9 2.4c-.8.4-1.3 1-1.3 1.9v.5m0 3v.01',
    bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9Zm4.3 13a1.94 1.94 0 0 0 3.4 0',
    code: 'm8 6-6 6 6 6m8-12 6 6-6 6',
    send: 'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z',
    mail: 'M3 5h18v14H3V5Zm0 0 9 7 9-7',
    link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1m2 5a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
    gauge: 'M12 14l4-4M4.9 19a9 9 0 1 1 14.2 0',
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 18, label }: { name: IconName; size?: number; label?: string } = $props();
</script>

<svg
  class="icon"
  class:spin={name === 'running'}
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
>
  <path d={PATHS[name]} />
</svg>

<style>
  .icon {
    flex: none;
    vertical-align: -0.15em;
  }
  .spin {
    animation: spin 2.4s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
