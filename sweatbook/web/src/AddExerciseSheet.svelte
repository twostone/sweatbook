<script lang="ts">
  import { untrack } from "svelte";
  import Sheet from "./Sheet.svelte";
  import Icon from "./Icon.svelte";
  import * as api from "./api";
  import { dropDraft } from "./drafts";
  import LoadStatus from "./LoadStatus.svelte";
  import { matchedAlias, searchCatalog } from "./logic/catalog";
  import { formatShortDate } from "./logic/format";
  import { addedBlock } from "./logic/session-list";
  import { mountedWatch } from "./mounted";
  import { pageLoad } from "./page-load.svelte";
  import { navigate, paths, replace } from "./router.svelte";
  import { app, changeSessionOnce, closeSheet, closeSheetThen, loadCatalog, rememberSheet, type SheetState } from "./store.svelte";
  import type { Exercise, SessionTree } from "./types";

  // Picks an exercise from the catalog for a new block, an existing one (superset) or in place of one. Creates nothing: a missing
  // exercise is made on its own page ("Übung anlegen"), which comes back here with it shown first.
  let { sheet }: { sheet: Extract<SheetState, { kind: "add-exercise" }> } = $props();

  // The form starts from the sheet as opened (or as remembered when coming back from "Übung anlegen").
  let query = $state(untrack(() => app.created?.name ?? sheet.query));
  let searchField: HTMLInputElement;

  // Searching is what the sheet is for, so the field gets the focus (the dialog would give it to "Schließen").
  $effect(() => {
    searchField.focus();
  });
  const target = untrack(() => sheet.target);
  const block = $derived(target.blockId ? app.session?.blocks.find((b) => b.id === target.blockId) : undefined);
  const replaced = $derived(target.replace ? block?.exercises.find((e) => e.id === target.replace) : undefined);

  // The catalog is already on the phone (stored copy) and is refreshed behind the list; searching needs no network.
  const load = pageLoad(loadCatalog, () => app.catalog !== null);
  const results = $derived(searchCatalog(app.catalog ?? [], query).filter((e) => !e.archived));

  // The exercise just made on "Übung anlegen" comes first.
  const createdId = $derived(app.created?.id);
  const sorted = $derived(createdId ? [...results].sort((a, b) => Number(b.id === createdId) - Number(a.id === createdId)) : results);

  function hint(e: Exercise): string {
    const alias = matchedAlias(e, query);
    if (alias) return `Alias: ${alias}`;
    if (e.id === createdId) return "neu angelegt";
    return e.last_used_at ? `zuletzt ${formatShortDate(e.last_used_at)}` : "";
  }

  const stillOpen = mountedWatch();
  let picked = $state<string | null>(null); // the row tapped, marked while the answer is on its way

  async function pick(e: Exercise) {
    const before = app.session;
    if (!before) return;
    picked = e.id;
    const write = () =>
      target.replace
        ? api.updateBlockExercise(target.replace, { exercise_id: e.id })
        : target.blockId
          ? api.addExerciseToBlock(target.blockId, e.id)
          : api.addBlock(target.sessionId, e.id);
    const landed = (fresh: SessionTree) =>
      target.replace
        ? fresh.blocks.some((b) => b.exercises.some((x) => x.id === target.replace && x.exercise.id === e.id))
        : addedBlock(before, fresh, e.id) !== null;
    const ok = await changeSessionOnce(target.sessionId, write, landed);
    picked = null;
    if (!ok) return;
    if (replaced) dropDraft(replaced); // its stored "next set" row belonged to the old exercise
    app.created = null;
    if (!stillOpen()) return;
    const added = app.session && addedBlock(before, app.session, e.id);
    // From the last block's page: on to the new block as its sibling, so "back" still leads to the overview.
    if (added && !target.blockId && target.openAfter) closeSheetThen(() => replace(paths.block(target.sessionId, added.id)));
    else closeSheet();
  }

  // "Übung anlegen" is a page on top of this sheet's history entry: back (or saving) returns to the sheet as it was.
  function createNew() {
    rememberSheet({ kind: "add-exercise", target, query });
    navigate(paths.newExercise(query.trim(), true));
  }
</script>

<Sheet title={target.replace ? "Übung ersetzen" : block ? "Zum Supersatz" : "Übung hinzufügen"}>
  {#if replaced}
    <p class="muted target">Ersetzt: {replaced.exercise.name}</p>
  {:else if block}
    <p class="muted target">Kommt dazu zu: {block.exercises.map((e) => e.exercise.name).join(" + ")}</p>
  {/if}
  <div class="search">
    <span class="icon"><Icon name="search" size={20} /></span>
    <label class="sr-only" for="exercise-search">Übung suchen</label>
    <input id="exercise-search" class="field" type="search" placeholder="Suchen" autocomplete="off" bind:value={query} bind:this={searchField} />
  </div>

  <div class="list">
    <h3 class="label">{query.trim() ? "Treffer" : "Zuletzt genutzt"}</h3>
    {#each sorted as e (e.id)}
      <button type="button" class="row" class:fresh={e.id === createdId} class:picked={e.id === picked} disabled={app.writing} aria-busy={e.id === picked} onclick={() => pick(e)}>
        <span>{e.name}</span><span class="muted small">{hint(e)}</span>
      </button>
    {:else}
      {#if app.catalog === null}
        <LoadStatus {load} />
      {:else}
        <p class="muted none">{app.catalog.length ? "Keine Übung gefunden." : "Der Katalog ist noch leer."}</p>
      {/if}
    {/each}
    <button type="button" class="row create" onclick={createNew}>
      <span class="create-text"><span class="muted small">Nicht dabei?</span><span>Im Katalog anlegen</span></span>
      <Icon name="chevron" size={20} />
    </button>
  </div>
</Sheet>

<style>
  .target {
    margin: -6px 0 0;
  }
  .search {
    position: relative;
  }
  .search .icon {
    position: absolute;
    left: 14px;
    top: 14px;
    color: var(--muted);
    display: flex;
  }
  .search .field {
    padding-left: 42px;
  }
  .list {
    display: flex;
    flex-direction: column;
    max-height: 55dvh;
    overflow-y: auto;
  }
  .list h3 {
    margin: 4px 4px 6px;
  }
  .row {
    width: 100%;
    min-height: 52px;
    border: 0;
    border-bottom: 1px solid var(--line);
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 4px;
    font-weight: 500;
    font-size: 17px;
    text-align: left;
  }
  .row.fresh {
    background: var(--accent-soft);
    border-radius: var(--radius-field);
    padding: 0 10px;
  }
  .row.picked {
    background: var(--accent-soft);
  }
  .row:disabled:not(.picked) {
    opacity: 0.5;
  }
  .small {
    font-size: 14px;
  }
  .none {
    padding: 8px 4px;
    margin: 0;
  }
  .create {
    border-bottom: 0;
    font-weight: 700;
    color: var(--accent-ink);
  }
  .create-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .create-text .muted {
    font-weight: 500;
  }
</style>
