<script lang="ts" module>
  import type { TaskRun } from '../../../shared/types.ts';

  // One dialog for the whole app; open it from anywhere.
  export const logTarget = $state<{ task: TaskRun | undefined; title: string }>({ task: undefined, title: '' });
  export function openLog(task: TaskRun, title: string): void {
    logTarget.task = task;
    logTarget.title = title;
  }
</script>

<script lang="ts">
  import type { TaskLogResponse } from '../../../shared/types.ts';
  import { getJson } from '../lib/api.ts';
  import { dateTime, duration } from '../lib/format.svelte.ts';
  import Icon from './Icon.svelte';
  import StatusBadge from './StatusBadge.svelte';

  let dialog: HTMLDialogElement | undefined = $state();
  let log = $state<TaskLogResponse | undefined>();
  let error = $state<string | undefined>();
  let loading = $state(false);
  let pre: HTMLPreElement | undefined = $state();
  let tail = $state(300);

  async function load(): Promise<void> {
    const t = logTarget.task;
    if (!t) return;
    loading = true;
    try {
      log = await getJson<TaskLogResponse>('/api/log', { source: t.source, instance: t.instance, upid: t.upid, tail });
      error = undefined;
      queueMicrotask(() => pre && (pre.scrollTop = pre.scrollHeight));
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (logTarget.task && dialog && !dialog.open) {
      log = undefined;
      error = undefined;
      tail = 300;
      dialog.showModal();
      void load();
    }
  });

  // running tasks: refresh every 5 s while open
  $effect(() => {
    if (logTarget.task?.state !== 'running') return;
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  });

  function close(): void {
    dialog?.close();
  }
  function onClose(): void {
    logTarget.task = undefined;
  }
  function classify(line: string): string {
    if (/^(ERROR|TASK ERROR)|\berror\b|failed/i.test(line)) return 'l-err';
    if (/^(WARN|TASK WARNINGS)|warning/i.test(line)) return 'l-warn';
    return '';
  }
</script>

<dialog bind:this={dialog} onclose={onClose} aria-labelledby="log-title">
  {#if logTarget.task}
    {@const t = logTarget.task}
    <header>
      <div>
        <h2 id="log-title">{logTarget.title}</h2>
        <div class="small muted meta">
          <StatusBadge state={t.state} />
          <span>{t.node}</span>
          <span>Start {dateTime(t.start)}</span>
          {#if t.end}<span>Dauer {duration(t.end - t.start)}</span>{/if}
        </div>
      </div>
      <button class="btn ghost" onclick={close} aria-label="Schließen"><Icon name="close" /></button>
    </header>
    <div class="body">
      {#if error}
        <p class="err">{error}</p>
      {:else if !log}
        <p class="muted">Log wird geladen …</p>
      {:else}
        {#if log.start > 0}
          <p class="small muted">
            Zeilen {log.start + 1}–{log.total} von {log.total}.
            {#if tail < 5000 && log.start > 0}
              <button class="btn" onclick={() => ((tail = Math.min(5000, tail * 4)), void load())}>Mehr anzeigen</button>
            {/if}
          </p>
        {/if}
        <pre bind:this={pre}>{#each log.lines as line, i (i)}<span class={classify(line)}>{line}</span>
{/each}</pre>
      {/if}
    </div>
    <footer class="small muted">
      <span class="mono upid">{t.upid}</span>
      <button class="btn" onclick={() => void load()} disabled={loading}><Icon name="refresh" /> Neu laden</button>
    </footer>
  {/if}
</dialog>

<style>
  dialog {
    width: min(1000px, calc(100vw - 32px));
    max-height: calc(100vh - 48px);
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: var(--backdrop, rgb(0 0 0 / 50%));
  }
  header,
  footer {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 16px;
  }
  header {
    border-bottom: 1px solid var(--border);
  }
  footer {
    border-top: 1px solid var(--border);
    align-items: center;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    align-items: center;
    margin-top: 6px;
  }
  .body {
    padding: 12px 16px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  pre {
    margin: 0;
    padding: 12px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font: 12.5px/1.5 var(--font-mono);
    overflow: auto;
    max-height: 60vh;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .l-err {
    color: var(--err);
  }
  .l-warn {
    color: var(--warn);
  }
  .err {
    color: var(--err);
  }
  .upid {
    overflow-wrap: anywhere;
    min-width: 0;
  }
</style>
