<!-- A modal dialog (native <dialog>: focus trapping, Escape and the backdrop come for free). -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    id,
    title,
    closeLabel,
    onclose,
    children
  }: { id: string; title: string; closeLabel: string; onclose?: () => void; children: Snippet } = $props();
  let dialog: HTMLDialogElement;
  let opened = $state(false);
  export function show() {
    opened = true;
    dialog.showModal();
  }
  export function close() {
    dialog.close();
  }
</script>

<!-- Labelled by aria-label rather than aria-labelledby: Firefox can crash when assistive
     technology reads the labelledby element list of a closed modal dialog. -->
<dialog {id} bind:this={dialog} aria-label={title} onclose={() => ((opened = false), onclose?.())}>
  <div class="head">
    <h2 id="{id}-title">{title}</h2>
    <button type="button" class="close" aria-label={closeLabel} onclick={close}>×</button>
  </div>
  {#if opened}
    <div class="body">{@render children()}</div>
  {/if}
</dialog>

<style>
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-3);
    margin-bottom: var(--space-4);
  }
  h2 {
    font-size: var(--text-lg);
  }
  .close {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    border: 1px solid var(--border);
    background: var(--surface-2);
    font-size: var(--text-lg);
    cursor: pointer;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
</style>
