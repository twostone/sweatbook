<script lang="ts">
  import type { PageLoad } from "./page-load.svelte";

  // In place of content that is not there yet: still loading, or failed with a way to try again.
  let { load }: { load: PageLoad } = $props();
</script>

{#if load.error}
  <div class="failed" role="alert">
    <p>{load.error}</p>
    <button type="button" class="btn" onclick={load.retry}>Erneut versuchen</button>
  </div>
{:else if !load.done}
  <p class="empty">Lade …</p>
{/if}

<style>
  .failed {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 24px 12px;
    text-align: center;
  }
  p {
    margin: 0;
  }
</style>
