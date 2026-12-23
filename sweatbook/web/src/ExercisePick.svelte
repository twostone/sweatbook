<script lang="ts">
  import LoadStatus from "./LoadStatus.svelte";
  import { searchCatalog } from "./logic/catalog";
  import { pageLoad } from "./page-load.svelte";
  import { app, loadCatalog } from "./store.svelte";
  import type { Exercise, ExerciseRef } from "./types";

  // A search over the catalog that hands back one exercise. Archived ones are left out.
  let { onpick, accept = () => true, label = "Übung suchen" }: { onpick: (e: ExerciseRef) => void; accept?: (e: Exercise) => boolean; label?: string } = $props();

  let query = $state("");
  const load = pageLoad(loadCatalog, () => app.catalog !== null);
  const results = $derived(searchCatalog(app.catalog ?? [], query).filter((e) => !e.archived && accept(e)));
</script>

<div class="pick">
  <input class="field" type="search" placeholder={label} aria-label={label} bind:value={query} />
  <ul>
    {#each results.slice(0, 8) as e (e.id)}
      <li>
        <button type="button" onclick={() => onpick({ id: e.id, name: e.name, fields: e.fields })}>{e.name}</button>
      </li>
    {:else}
      {#if app.catalog === null}
        <li><LoadStatus {load} /></li>
      {:else}
        <li class="muted none">Keine Übung gefunden.</li>
      {/if}
    {/each}
  </ul>
</div>

<style>
  .pick {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li button {
    width: 100%;
    min-height: var(--tap);
    border: 0;
    border-bottom: 1px solid var(--line);
    background: transparent;
    text-align: left;
    padding: 0 4px;
    font-weight: 600;
  }
  .none {
    padding: 10px 4px;
  }
</style>
