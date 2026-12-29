<script lang="ts">
  import ProfileLink from "./ProfileLink.svelte";
  import Icon from "./Icon.svelte";
  import OutboxStatus from "./OutboxStatus.svelte";
  import * as api from "./api";
  import { blockLabel, formatSessionDate } from "./logic/format";
  import { cardLine } from "./logic/plan";
  import { blockStatus, doneCount, overviewTarget } from "./logic/flow";
  import { barParts, formatWeightedSets, MUSCLE_LABELS, sessionMuscles } from "./logic/muscles";
  import MuscleMap from "./MuscleMap.svelte";
  import { goUp, navigate, paths } from "./router.svelte";
  import { app, changeSession, finishSession, openSheet } from "./store.svelte";
  import type { SessionBlock, SessionTree } from "./types";

  // The overview of one session, live or done: a card per block, "Weiter" to the block to go on with.
  let { session }: { session: SessionTree } = $props();

  let reordering = $state(false);
  const ended = $derived(session.ended_at !== null);
  const target = $derived(overviewTarget(session.blocks, ended));
  const done = $derived(doneCount(session.blocks, ended));
  // Derived here, not taken from the server: sets answer with themselves only and land in this tree.
  const muscles = $derived(sessionMuscles(session.blocks));
  const maxSets = $derived(Math.max(...muscles.muscles.map((m) => m.sets), 1));
  // The map gives the overview; the list shows the most trained groups and the rest on request.
  const MUSCLE_PREVIEW = 5;
  let allMuscles = $state(false);
  const shownMuscles = $derived(allMuscles ? muscles.muscles : muscles.muscles.slice(0, MUSCLE_PREVIEW));
  const roleText = (primary: number, secondary: number) =>
    [primary && `${primary} primär`, secondary && `${secondary} sekundär`].filter(Boolean).join(" · ");

  const addExercise = () => openSheet({ kind: "add-exercise", target: { sessionId: session.id, blockId: null, openAfter: false }, query: "" });

  function move(index: number, by: -1 | 1) {
    const ids = session.blocks.map((b) => b.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id!);
    changeSession(() => api.setBlockOrder(session.id, ids));
  }

  const line = cardLine;

  const statusText = { done: "erledigt", current: "läuft", open: "offen" } as const;
  const cardLabel = (block: SessionBlock, i: number) =>
    `${block.type === "superset" ? "Supersatz " : ""}${blockLabel(block)}, ${statusText[blockStatus(session.blocks, i, ended)]}`;
</script>

<div class="page">
  <header class="head">
    <button type="button" class="icon-btn" aria-label="Zum Start" onclick={() => goUp(paths.start())}><Icon name="back" /></button>
    <div class="titles">
      <button type="button" class="date label" onclick={() => openSheet({ kind: "session", sessionId: session.id })}>
        {formatSessionDate(session.started_at)}
        <Icon name="pencil" size={13} />
        <span class="sr-only">Session bearbeiten</span>
      </button>
      <h1 class="display">{session.title ?? "Training"}</h1>
    </div>
    {#if session.ended_at === null}
      <button type="button" class="btn pill" disabled={app.writing} aria-busy={app.writing} onclick={() => finishSession(session)}>Fertig</button>
    {/if}
    <ProfileLink />
  </header>

  {#if session.blocks.length}
    <div class="progress">
      <div class="label progress-text">
        <span>Fortschritt</span><span><span class="accent">{done}</span> von {session.blocks.length} Blöcken</span>
      </div>
      <div class="bar" style:grid-template-columns="repeat({session.blocks.length}, minmax(0, 1fr))" aria-hidden="true">
        {#each session.blocks as _, i (i)}
          <span class={blockStatus(session.blocks, i, ended)}></span>
        {/each}
      </div>
    </div>
  {/if}

  <main>
    {#each session.plan?.notes ?? [] as note (note)}
      <p class="plan-note muted">{note}</p>
    {/each}
    {#each session.blocks as block, i (block.id)}
      {@const status = blockStatus(session.blocks, i, ended)}
      <div class="card-row">
        <a class="card block {status}" href={paths.block(session.id, block.id)}
          aria-label={cardLabel(block, i)}
          onclick={(e) => {
            e.preventDefault();
            navigate(paths.block(session.id, block.id));
          }}
        >
          <span class="ring {status}" aria-hidden="true">
            {#if status === "done"}<Icon name="check" size={18} />{:else if status === "current"}<span class="dot"></span>{/if}
          </span>
          <span class="body">
            {#if block.type === "superset"}
              <span class="kicker">Supersatz{status === "current" ? " · läuft" : ""}</span>
              {#each block.exercises as be, j (be.id)}
                <span class="name small">A{j + 1} {be.exercise.name}</span>
                <span class="meta">{line(be)}</span>
                {#if be.note}<span class="meta note">„{be.note}“</span>{/if}
              {/each}
            {:else}
              <span class="name">{block.exercises[0]?.exercise.name}</span>
              <span class="meta">{block.exercises[0] ? line(block.exercises[0]) : ""}</span>
              {#if block.exercises[0]?.note}<span class="meta note">„{block.exercises[0].note}“</span>{/if}
            {/if}
          </span>
          {#if !reordering}<span class="chev"><Icon name="chevron" size={20} /></span>{/if}
        </a>
        {#if reordering}
          <div class="moves">
            <button type="button" class="icon-btn" aria-label="{blockLabel(block)} nach oben" disabled={i === 0} onclick={() => move(i, -1)}><Icon name="up" /></button>
            <button type="button" class="icon-btn" aria-label="{blockLabel(block)} nach unten" disabled={i === session.blocks.length - 1} onclick={() => move(i, 1)}
              ><Icon name="down" /></button
            >
          </div>
        {/if}
      </div>
    {:else}
      <p class="empty">Noch keine Übung in dieser Session.</p>
    {/each}
    {#if session.blocks.length > 1}
      <button type="button" class="link-btn reorder" onclick={() => (reordering = !reordering)}>
        {reordering ? "Reihenfolge fertig" : "Reihenfolge ändern"}
      </button>
    {/if}
    {#if muscles.muscles.length || muscles.untagged_sets}
      <section class="card muscles" aria-labelledby="muscles-title">
        <h2 id="muscles-title" class="label">Muskelgruppen</h2>
        {#if muscles.muscles.length}
          <MuscleMap summary={muscles} />
          <ul>
            {#each shownMuscles as m (m.muscle)}
              {@const bar = barParts(m, maxSets)}
              <li>
                <span class="muscle-name">{MUSCLE_LABELS[m.muscle]}</span>
                <span class="muscle-sets">{formatWeightedSets(m.sets)}<small>{roleText(m.primary_sets, m.secondary_sets)}</small></span>
                <span class="muscle-bar" aria-hidden="true"
                  ><span class="bar-primary" style:width="{bar.primary * 100}%"></span><span class="bar-secondary" style:width="{bar.secondary * 100}%"></span></span
                >
              </li>
            {/each}
          </ul>
          {#if muscles.muscles.length > MUSCLE_PREVIEW}
            <button type="button" class="link-btn" aria-expanded={allMuscles} onclick={() => (allMuscles = !allMuscles)}>
              {allMuscles ? "Weniger zeigen" : `Alle ${muscles.muscles.length} zeigen`}
            </button>
          {/if}
          <p class="muted hint legend">
            <span><i class="mark bar-primary" aria-hidden="true"></i>primär zählt voll</span>
            <span><i class="mark bar-secondary" aria-hidden="true"></i>sekundär halb</span>
          </p>
        {/if}
        {#if muscles.untagged_sets}
          <p class="muted hint">{muscles.untagged_sets} {muscles.untagged_sets === 1 ? "Satz" : "Sätze"} ohne Muskelgruppe</p>
        {/if}
      </section>
    {/if}
  </main>

  <OutboxStatus />
  <footer>
    {#if !target}
      <button type="button" class="btn big primary grow" onclick={addExercise}><Icon name="plus" />Übung hinzufügen</button>
    {:else}
      <button type="button" class="btn big square" aria-label="Übung hinzufügen" onclick={addExercise}><Icon name="plus" /></button>
      <button type="button" class="btn big primary next" onclick={() => navigate(paths.block(session.id, target.id))}>
        <span class="next-text"><small>Weiter</small><span>{blockLabel(target)}</span></span>
        <Icon name="arrow-right" />
      </button>
    {/if}
  </footer>
</div>

<style>
  .muscles {
    margin-top: 8px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .muscles h2 {
    margin: 0;
  }
  .muscles ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .muscles li {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px 12px;
  }
  .muscle-name {
    font-weight: 600;
  }
  .muscle-sets {
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    text-align: right;
  }
  .muscle-sets small {
    display: block;
    font-size: 12px;
  }
  .muscle-bar {
    grid-column: 1 / -1;
    height: 8px;
    border-radius: 4px;
    background: var(--line);
    overflow: hidden;
    display: flex;
  }
  .bar-primary {
    background: var(--heat-4);
  }
  /* Hatched: secondary sets count half, the stripes keep them apart from primary without relying on colour alone. */
  .bar-secondary {
    background: repeating-linear-gradient(-45deg, var(--heat-3) 0 3px, var(--heat-2) 3px 6px);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
  }
  .mark {
    display: inline-block;
    width: 14px;
    height: 8px;
    border-radius: 2px;
    margin-right: 6px;
    vertical-align: middle;
  }
  .hint {
    margin: 0;
    font-size: 13px;
  }
  .plan-note {
    margin: 0;
    padding: 0 4px;
    font-style: italic;
  }
  .head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 14px 14px 10px 4px;
  }
  .titles {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .date {
    align-self: flex-start;
    min-height: var(--tap);
    margin: -8px 0 -8px;
    border: 0;
    background: transparent;
    padding: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
  }
  h1 {
    font-size: 34px;
    overflow-wrap: anywhere;
  }
  .pill {
    min-height: var(--tap);
    border-radius: calc(var(--tap) / 2);
    font-family: var(--font);
    font-size: 14px;
    font-weight: 700;
  }
  .progress {
    padding: 4px 16px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .progress-text {
    display: flex;
    justify-content: space-between;
  }
  .accent {
    color: var(--accent-ink);
  }
  .bar {
    display: grid;
    gap: 4px;
  }
  .bar span {
    height: 6px;
    border-radius: 3px;
    background: var(--line);
  }
  .bar .done {
    background: var(--accent-ink);
  }
  .bar .current {
    background: var(--accent-ink);
    opacity: 0.45;
  }
  .card-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .block {
    flex: 1;
    min-width: 0;
    min-height: 76px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 10px 14px 14px;
  }
  .block.current {
    background: var(--accent-soft);
    outline: 2px solid var(--accent-ink);
    outline-offset: -2px;
  }
  .ring {
    width: 34px;
    height: 34px;
    flex: none;
    border-radius: 50%;
    border: 2px solid var(--line-strong);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .ring.done {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  .ring.current {
    border-color: var(--accent-ink);
  }
  .dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--accent-ink);
  }
  .body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .kicker {
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--accent-ink);
  }
  .name {
    font: 800 22px/1 var(--display);
    text-transform: uppercase;
    letter-spacing: 0.02em;
    overflow-wrap: anywhere;
  }
  .name.small {
    font-size: 20px;
  }
  .meta {
    font-weight: 500;
    font-size: 15px;
    color: var(--muted);
  }
  .note {
    font-style: italic;
    overflow-wrap: anywhere;
  }
  .chev {
    color: var(--muted);
    display: flex;
  }
  .moves {
    display: flex;
    flex-direction: column;
  }
  .reorder {
    align-self: center;
    color: var(--muted);
  }
  .square {
    width: 60px;
    padding: 0;
    flex: none;
  }
  .grow {
    flex: 1;
  }
</style>
