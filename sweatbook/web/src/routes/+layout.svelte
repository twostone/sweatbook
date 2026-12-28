<script lang="ts">
  import "@fontsource/barlow/400.css";
  import "@fontsource/barlow/500.css";
  import "@fontsource/barlow/600.css";
  import "@fontsource/barlow/700.css";
  import "@fontsource/barlow-condensed/600.css";
  import "@fontsource/barlow-condensed/700.css";
  import "@fontsource/barlow-condensed/800.css";
  import "../app.css";
  import "../theme.svelte";
  import { page } from "$app/state";
  import AddExerciseSheet from "../AddExerciseSheet.svelte";
  import BlockMenuSheet from "../BlockMenuSheet.svelte";
  import LogPlannedSheet from "../LogPlannedSheet.svelte";
  import OutboxRefusals from "../OutboxRefusals.svelte";
  import LogSessionSheet from "../LogSessionSheet.svelte";
  import ProgressBar from "../ProgressBar.svelte";
  import SessionSheet from "../SessionSheet.svelte";
  import { retryLoads } from "../page-load.svelte";
  import { app, dismissError, init } from "../store.svelte";

  let { children } = $props();

  init();
</script>

<div id="app">
  <div class="frame" class:wide={page.route.id === "/programs/[programId]"} aria-busy={app.running > 0}>
    <ProgressBar />
    {#if app.error && app.sheet.kind === "none"}
      <div class="error" role="alert">
        <span>{app.error}</span>
        <button type="button" class="link-btn" onclick={dismissError}>OK</button>
      </div>
    {/if}
    <OutboxRefusals />
    {#if app.stale}
      <div class="notice" role="status">
        <span>Offline: gespeicherter Stand. Neue Sätze werden gesendet, sobald die Verbindung wieder da ist.</span>
        <button type="button" class="link-btn" onclick={retryLoads}>Neu laden</button>
      </div>
    {/if}

    {#if !app.ready}
      <p class="empty">Lade …</p>
    {:else if !app.me}
      <div class="empty"><button type="button" class="btn" disabled={app.running > 0} onclick={init}>Erneut versuchen</button></div>
    {:else}
      <!-- Another user than the stored one: every page starts over with the right data. -->
      {#key app.me.id}
        {@render children()}
      {/key}
    {/if}
  </div>

  {#if app.sheet.kind === "add-exercise"}
    <AddExerciseSheet sheet={app.sheet} />
  {:else if app.sheet.kind === "session" && app.session}
    <SessionSheet session={app.session} />
  {:else if app.sheet.kind === "log-session"}
    <LogSessionSheet />
  {:else if app.sheet.kind === "log-planned"}
    <LogPlannedSheet plannedId={app.sheet.plannedId} />
  {:else if app.sheet.kind === "block-menu" && app.session}
    <BlockMenuSheet session={app.session} blockId={app.sheet.blockId} />
  {/if}
</div>

<style>
  .frame {
    width: 100%;
    max-width: 480px;
    position: relative; /* for the progress bar */
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  /* The plan grid uses the whole window; ProgramView lets its page grow too. */
  @media (min-width: 900px) {
    .frame.wide {
      max-width: none;
    }
  }
  .frame > :global(.page) {
    flex: 1;
    min-height: 0;
  }
  .error,
  .notice {
    margin-top: 8px;
  }
</style>
