<script lang="ts">
  import { dialog } from '../lib/confirm.svelte.ts';

  let el = $state<HTMLDialogElement | undefined>();

  $effect(() => {
    if (!el) return;
    if (dialog.current && !el.open) el.showModal();
    if (!dialog.current && el.open) el.close();
  });

  function done(ok: boolean): void {
    const req = dialog.current;
    dialog.current = undefined;
    req?.resolve(ok);
  }
</script>

<dialog class="confirm" bind:this={el} aria-labelledby="confirm-title" oncancel={(e) => (e.preventDefault(), done(false))}>
  {#if dialog.current}
    <h2 id="confirm-title">{dialog.current.title}</h2>
    {#if dialog.current.message}<p>{dialog.current.message}</p>{/if}
    <div class="buttons">
      {#if dialog.current.action}
        <button class="btn" type="button" onclick={() => done(false)}>Abbrechen</button>
        <button class="btn {dialog.current.danger ? 'danger filled' : 'primary'}" type="button" onclick={() => done(true)}>{dialog.current.action}</button>
      {:else}
        <button class="btn primary" type="button" onclick={() => done(true)}>Schließen</button>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  h2 {
    font-size: var(--fs-body);
  }
  p {
    margin: 10px 0 0;
    color: var(--text-muted);
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 20px;
  }
  .buttons .btn {
    flex: 1 1 8rem;
  }
</style>
