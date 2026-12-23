<script lang="ts">
  import TopBar from "./TopBar.svelte";
  import LoadStatus from "./LoadStatus.svelte";
  import SessionRow from "./SessionRow.svelte";
  import * as api from "./api";
  import { goUp, paths } from "./router.svelte";
  import { pageLoad } from "./page-load.svelte";
  import { guard } from "./store.svelte";
  import type { SessionSummary } from "./types";

  // Every session, newest first, page by page.
  let sessions = $state<SessionSummary[]>([]);
  let more = $state(false); // the last page was full, so older sessions may exist
  let busy = $state(false); // a second tap must not load the same page twice
  const PAGE = 20; // sessions per load

  async function append(before?: string) {
    const page = await api.listSessions(PAGE, before);
    sessions = [...sessions, ...page];
    more = page.length === PAGE;
  }

  const load = pageLoad(() => append());

  async function loadMore() {
    if (busy) return;
    busy = true;
    await guard(() => append(sessions.at(-1)?.started_at));
    busy = false;
  }
</script>

<div class="page">
  <TopBar label="Start" backLabel="Zum Start" onback={() => goUp(paths.start())} />
  <main>
    <h1 class="display page-title">Verlauf</h1>
    {#each sessions as s (s.id)}
      <SessionRow session={s} />
    {:else}
      {#if load.done}<p class="empty">Noch keine Sessions.</p>{:else}<LoadStatus {load} />{/if}
    {/each}
    {#if more}
      <button type="button" class="btn" disabled={busy} onclick={loadMore}>Mehr laden</button>
    {/if}
  </main>
</div>
