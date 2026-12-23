<script lang="ts">
  import Sheet from "./Sheet.svelte";
  import * as api from "./api";
  import { mountedWatch } from "./mounted";
  import { goUp, paths } from "./router.svelte";
  import { app, changeSessionOnce, closeSheet, closeSheetThen, openSheet } from "./store.svelte";
  import type { SessionTree } from "./types";

  // The "…" menu of a block: make it a superset, replace or take out an exercise, remove the block.
  let { session, blockId }: { session: SessionTree; blockId: string } = $props();

  const block = $derived(session.blocks.find((b) => b.id === blockId));
  let confirmRemove = $state(false);
  const setCount = $derived(block?.exercises.reduce((n, e) => n + e.sets.length, 0) ?? 0);

  const addToBlock = () => openSheet({ kind: "add-exercise", target: { sessionId: session.id, blockId, openAfter: false }, query: "" });
  // Only without sets (server rule): they were done with the old exercise.
  const replaceable = $derived(block?.exercises.filter((e) => e.sets.length === 0) ?? []);
  const replaceExercise = (blockExerciseId: string) =>
    openSheet({ kind: "add-exercise", target: { sessionId: session.id, blockId, openAfter: false, replace: blockExerciseId }, query: "" });

  const stillOpen = mountedWatch();

  // Taking out the last exercise removes the block (server rule), so the page goes back to the overview then.
  async function removeExercise(blockExerciseId: string) {
    const last = block?.exercises.length === 1;
    const gone = (fresh: SessionTree) => !fresh.blocks.some((b) => b.exercises.some((e) => e.id === blockExerciseId));
    if (!(await changeSessionOnce(session.id, () => api.removeBlockExercise(blockExerciseId), gone)) || !stillOpen()) return;
    if (last) closeSheetThen(() => goUp(paths.session(session.id)));
    else closeSheet();
  }

  async function removeBlock() {
    const gone = (fresh: SessionTree) => !fresh.blocks.some((b) => b.id === blockId);
    if ((await changeSessionOnce(session.id, () => api.deleteBlock(blockId), gone)) && stillOpen()) closeSheetThen(() => goUp(paths.session(session.id)));
  }
</script>

<Sheet title="Optionen">
  {#if block}
    <div class="actions">
      <button type="button" class="btn" onclick={addToBlock}>{block.type === "superset" ? "Übung zum Supersatz" : "Zu Supersatz machen"}</button>
      {#each replaceable as be (be.id)}
        <button type="button" class="btn" onclick={() => replaceExercise(be.id)}>{block.type === "superset" ? `${be.exercise.name} ersetzen` : "Übung ersetzen"}</button>
      {/each}
      {#if block.type === "superset"}
        {#each block.exercises as be, i (be.id)}
          <button type="button" class="btn" disabled={app.writing} onclick={() => removeExercise(be.id)}>A{i + 1} {be.exercise.name} entfernen</button>
        {/each}
      {/if}
      {#if confirmRemove}
        <p class="warn">{setCount ? `Der Block hat ${setCount} ${setCount === 1 ? "Satz" : "Sätze"}, sie werden mit gelöscht.` : "Block entfernen?"}</p>
        <button type="button" class="btn danger" disabled={app.writing} aria-busy={app.writing} onclick={removeBlock}>Wirklich entfernen</button>
      {:else}
        <button type="button" class="btn danger" onclick={() => (confirmRemove = true)}>Aus der Session entfernen</button>
      {/if}
    </div>
  {/if}
</Sheet>

<style>
  .actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .actions .btn {
    justify-content: flex-start;
    min-height: 52px;
  }
  .warn {
    margin: 4px 0 0;
    color: var(--danger);
    font-weight: 600;
  }
</style>
