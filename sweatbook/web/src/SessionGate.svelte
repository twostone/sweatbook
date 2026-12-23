<script lang="ts">
  import type { Snippet } from "svelte";
  import LoadStatus from "./LoadStatus.svelte";
  import TopBar from "./TopBar.svelte";
  import { pageLoad } from "./page-load.svelte";
  import { goUp, paths } from "./router.svelte";
  import { app, leaveSession, openSession } from "./store.svelte";

  // Loads the session its pages show; they appear as soon as there is a stored copy or the answer.
  let { sessionId, children }: { sessionId: string; children: Snippet } = $props();

  const shown = $derived(app.session?.id === sessionId);
  const load = pageLoad(
    () => openSession(sessionId),
    () => shown,
  );
  $effect(() => leaveSession);
</script>

{#if shown}
  {@render children()}
{:else}
  <div class="page">
    <TopBar label="Start" backLabel="Zum Start" onback={() => goUp(paths.start())} />
    <main><LoadStatus {load} /></main>
  </div>
{/if}
