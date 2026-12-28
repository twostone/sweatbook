<script lang="ts">
  import ProfileLink from "./ProfileLink.svelte";
  import Icon from "./Icon.svelte";
  import LoadStatus from "./LoadStatus.svelte";
  import ViceScene from "./ViceScene.svelte";
  import SessionRow from "./SessionRow.svelte";
  import { formatSessionDate } from "./logic/format";
  import { navigate, paths } from "./router.svelte";
  import { weekDates } from "./logic/plan";
  import { pageLoad } from "./page-load.svelte";
  import { app, loadStart, openSheet, startSession } from "./store.svelte";
  import { theme } from "./theme.svelte";

  // Start: carry on with the open session, start a new one or enter a past one, the latest sessions, and the way to
  // the history and the catalog.
  const load = pageLoad(loadStart, () => app.sessions !== null);

  // Next workout of every followed program: joined and not archived. A shared program the user has not joined stays
  // off the start page. A finished one shows "abgeschlossen" until it is archived on its page.
  const programs = $derived(app.programs ?? []);

  const open = $derived(app.sessions?.find((s) => s.ended_at === null));
  const recent = $derived(app.sessions?.filter((s) => s !== open) ?? []);
</script>

<div class="page">
  <header class="head" class:scenic={theme.current === "vice"}>
    {#if theme.current === "vice"}<ViceScene />{/if}
    <div class="titles">
      <h1 class="display">Sweatbook</h1>
      {#if app.me?.display_name}<p class="muted">Hallo {app.me.display_name}</p>{/if}
    </div>
    <ProfileLink />
  </header>

  <main>
    {#if open}
      <a
        class="card live"
        href={paths.session(open.id)}
        onclick={(e) => {
          e.preventDefault();
          navigate(paths.session(open.id));
        }}
      >
        <span class="body">
          <span class="kicker">Läuft · {formatSessionDate(open.started_at)}</span>
          <span class="name">{open.title ?? "Training"}</span>
          <span class="muted">{open.block_count} Übungen · {open.set_count} Sätze</span>
        </span>
        <span class="label go">Weiter <Icon name="arrow-right" size={18} /></span>
      </a>
    {/if}

    {#each programs as p (p.id)}
      <a
        class="card next-workout"
        href={p.next ? paths.plannedSession(p.id, p.next.planned_session_id) : paths.program(p.id)}
        onclick={(e) => {
          e.preventDefault();
          navigate(p.next ? paths.plannedSession(p.id, p.next.planned_session_id) : paths.program(p.id));
        }}
      >
        <span class="body">
          <span class="kicker">{p.name}</span>
          {#if p.next}
            <span class="name">Nächstes Workout: Woche {p.next.week} · {p.next.label}</span>
            <span class="muted">{p.next.phase ? `${p.next.phase} · ` : ""}{weekDates(p.start_date, p.next.week)}</span>
          {:else}
            <span class="name">Abgeschlossen</span>
            <span class="muted">{p.done} von {p.total} Einheiten</span>
          {/if}
        </span>
        <Icon name="chevron" size={20} />
      </a>
    {/each}

    {#if recent.length}
      <div class="section">
        <h2 class="label">Zuletzt</h2>
        <button type="button" class="link-btn" onclick={() => navigate(paths.history())}>Alle Sessions</button>
      </div>
      {#each recent as s (s.id)}
        <SessionRow session={s} />
      {/each}
    {:else if app.sessions === null}
      <LoadStatus {load} />
    {:else if !open}
      <p class="empty">Noch keine Sessions.</p>
    {/if}
    <button type="button" class="link-btn log" onclick={() => openSheet({ kind: "log-session" })}>Training nachtragen</button>
  </main>

  <footer>
    <button type="button" class="btn big side" onclick={() => navigate(paths.catalog())}>Katalog</button>
    <button type="button" class="btn big side" onclick={() => navigate(paths.programs())}>Pläne</button>
    <button type="button" class="btn big grow" class:primary={!open} disabled={app.writing} aria-busy={app.writing} onclick={startSession}>
      <Icon name="plus" />Neue Session
    </button>
  </footer>
</div>

<style>
  .head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 24px 8px 12px 16px;
  }
  .titles {
    flex: 1;
    min-width: 0;
  }
  h1 {
    font-size: 44px;
  }
  .head p {
    margin: 6px 0 0;
  }
  .scenic {
    position: relative; /* for the scene */
    min-height: 150px;
    margin-bottom: 12px;
    color: #ffffff;
  }
  .scenic .titles,
  .scenic > :global(button) {
    position: relative; /* above the scene */
  }
  .scenic > :global(button) {
    background: rgb(26 8 51 / 0.65); /* the icon must stand out from sun and palms */
  }
  .scenic .muted {
    color: #f3dcff;
  }
  /* Katalog and Pläne next to "Neue Session" must fit a 375 px phone. */
  .side {
    flex: none;
    padding: 0 12px;
    font-size: 15px;
  }
  .grow {
    flex: 1;
  }
  .next-workout {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px;
    color: var(--ink);
  }
  .next-workout :global(svg) {
    color: var(--muted);
    flex: none;
  }
  .live {
    display: flex;
    align-items: center;
    gap: 12px;
    background: var(--accent-soft);
    outline: 2px solid var(--accent-ink);
    outline-offset: -2px;
  }
  .body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kicker {
    font-weight: 700;
    font-size: 12px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--accent-ink);
  }
  .name {
    font: 800 26px/1 var(--display);
    text-transform: uppercase;
    overflow-wrap: anywhere;
  }
  .go {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--ink);
  }
  .section {
    margin: 12px 4px 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .section h2 {
    margin: 0;
  }
  .log {
    align-self: center;
    color: var(--muted);
  }
</style>
