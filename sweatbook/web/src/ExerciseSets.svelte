<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import LoggedSet from "./LoggedSet.svelte";
  import SetRow from "./SetRow.svelte";
  import { draftInput, dropDraft, freshDraft, headings, initialDraft, keepDraft, type DraftRow } from "./drafts";
  import { formatShortDate, summarize } from "./logic/format";
  import { formatPlanLine, formatTest, setProgress } from "./logic/plan";
  import { parseQuickEntry, quickEntryExample, quickEntryField } from "./logic/quick-entry";
  import type { RowField } from "./logic/set-row";
  import * as api from "./api";
  import { addSets, app, guard, loadSession } from "./store.svelte";
  import type { Field, SessionExercise } from "./types";

  // The sets of one exercise in a block: logged sets, the highlighted "next set" row and "+ Satz". In a superset the
  // block owns the drafts (bound here) so "+ Runde" can send all of them at once.
  let {
    be,
    tag = null,
    draft = $bindable(),
    highlight = true,
    compact = false,
  }: { be: SessionExercise; tag?: string | null; draft?: DraftRow; highlight?: boolean; compact?: boolean } = $props();

  // Keyed by the block exercise (each block page is keyed), so the draft is set up once.
  if (draft === undefined) draft = initialDraft(untrack(() => be));
  const fields = $derived(be.exercise.fields);
  const who = $derived(tag ?? be.exercise.name);
  let invalid = $state<RowField | null>(null);
  let quick = $state("");
  let quickInvalid = $state(false);
  let busy = $state(false);
  let unsent = $state(false); // "+ Satz" failed: the row says so until it goes through

  async function addSet() {
    const input = draftInput(draft!, fields);
    invalid = input.ok ? null : input.field;
    if (!input.ok || busy) return;
    busy = true;
    keepDraft(be, $state.snapshot(draft!));
    unsent = !(await addSets(be.id, [input.set]));
    if (!unsent) {
      dropDraft(be);
      draft = freshDraft(be);
    }
    busy = false;
  }

  async function addQuick(e: SubmitEvent) {
    e.preventDefault();
    const sets = parseQuickEntry(quick, fields);
    quickInvalid = sets === null;
    if (!sets || busy) return;
    busy = true;
    if (await addSets(be.id, sets)) {
      quick = "";
      dropDraft(be);
      draft = freshDraft(be);
    }
    busy = false;
  }

  // "Rückgängig" on a test value a set produced: the sets stay, the session is loaded again without the value.
  const undoTest = (id: string) =>
    guard(async () => {
      await api.deleteTest(id);
      if (app.session) await loadSession(app.session.id);
    });

  // Only exercises with a single value field have a quick entry (kg + reps, time, distance, …).
  const quickExample = $derived(quickEntryExample(fields));
  const QUICK_VALUE_NAME: Partial<Record<Field, string>> = { reps: "Wdh.", duration: "Zeit", distance: "Meter" };
  const quickValueName = $derived(QUICK_VALUE_NAME[quickEntryField(fields) ?? "reps"]);
</script>

{#if be.planned}
  <div class="soll" class:tile={!compact}>
    <span class="label">Soll{be.planned.label ? ` · ${be.planned.label}` : ""}</span>
    {#if be.planned.exercise && be.planned.exercise.id !== be.exercise.id}<span class="muted progress">statt {be.planned.exercise.name}</span>{/if}
    <span class="num-text">{formatPlanLine(be.planned)}</span>
    <span class="muted progress">{setProgress(be.planned, be.sets.length)}{be.planned.rest ? ` · Pause ${be.planned.rest}` : ""}</span>
    {#if be.planned.note}<span class="muted progress">„{be.planned.note}“</span>{/if}
  </div>
{/if}
{#if be.planned?.test}
  <p class="test-note" role="status">
    Neuer Testwert · {formatTest(be.planned.test)}
    <button type="button" class="link-btn" onclick={() => undoTest(be.planned!.test!.id)}>Rückgängig</button>
  </p>
{/if}

{#if be.last_time}
  <p class="last" class:tile={!compact}>
    <span class="label">Letztes Mal · {formatShortDate(be.last_time.started_at)}</span>
    <span class="num-text">{summarize(be.last_time.sets, fields)}</span>
  </p>
{/if}

<div class="sets">
  <div class="heads set-grid" style:--fields={fields.length} aria-hidden="true">
    <span></span>
    {#each headings(fields) as h (h)}<span>{h}</span>{/each}
    <span>Max</span><span></span>
  </div>
  {#each be.sets as set, i (set.id)}
    <LoggedSet {set} blockExerciseId={be.id} {fields} index={i + 1} label="{tag ? `${tag} ` : ''}Satz {i + 1}" />
  {/each}
  {#if draft}
    <SetRow
      {fields}
      index={String(be.sets.length + 1)}
      label="{who} nächster Satz"
      bind:text={() => draft!, (t) => (draft = { ...draft!, ...t })}
      bind:isMax={() => draft!.is_max, (v) => (draft = { ...draft!, is_max: v })}
      bind:note={() => draft!.note, (v) => (draft = { ...draft!, note: v })}
      draft
      due={highlight}
      {invalid}
      unsaved={unsent}
      onretry={addSet}
      onchange={() => keepDraft(be, $state.snapshot(draft!))}
      oninput={() => keepDraft(be, $state.snapshot(draft!))}
    />
  {/if}
  {#if be.sets.length === 0 && !compact}
    <p class="hint muted">Werte prüfen, dann „+ Satz“.{fields.includes("weight") ? " Kein Gewicht = Körpergewicht." : ""}</p>
  {/if}
</div>

<div class="actions" class:compact>
  <button type="button" class="btn" class:strong={!compact} disabled={busy} onclick={addSet}>
    <Icon name="plus" size={18} />Satz
  </button>
  {#if !compact && quickExample}
    <form class="quick" onsubmit={addQuick}>
      <label class="sr-only" for="quick-{be.id}">Schnelleingabe {be.exercise.name}</label>
      <input
        id="quick-{be.id}"
        class="quick-input"
        class:invalid={quickInvalid}
        placeholder="Schnell: {quickExample}"
        autocomplete="off"
        enterkeyhint="done"
        bind:value={quick}
        oninput={() => (quickInvalid = false)}
      />
    </form>
  {/if}
</div>
{#if quickInvalid}
  <p class="quick-help" role="alert">So geht’s: Sätze × {quickValueName}{fields.includes("weight") ? " @ kg" : ""}, z. B. {quickExample}</p>
{/if}

<style>
  .soll {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 15px;
  }
  .soll .num-text {
    font-size: 18px;
  }
  .soll.tile {
    background: var(--accent-soft);
    border-radius: var(--radius-field);
    padding: 10px 12px;
  }
  .soll.tile .num-text {
    font-size: 20px;
  }
  .progress {
    font-size: 14px;
  }
  .test-note {
    margin: 0;
    font-weight: 700;
    color: var(--accent-ink);
  }
  .last {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 15px;
  }
  .last .num-text {
    font-size: 18px;
  }
  .last.tile {
    background: var(--surface);
    border-radius: var(--radius-field);
    padding: 10px 12px;
  }
  .last.tile .num-text {
    font-size: 20px;
  }
  .sets {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .heads {
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--muted);
    text-align: center;
  }
  .hint {
    margin: 0 0 0 30px;
    font-size: 14px;
  }
  .actions {
    display: flex;
    gap: 8px;
    margin-top: 6px;
  }
  .actions .btn {
    min-height: 52px;
  }
  .actions.compact .btn {
    min-height: var(--tap);
    font-size: 16px;
  }
  .quick {
    flex: 1;
    min-width: 0;
  }
  .quick-input {
    width: 100%;
    height: 52px;
    border: 1.5px dashed var(--line-strong);
    border-radius: var(--radius-field);
    background: transparent;
    padding: 0 12px;
    font-weight: 600;
  }
  .quick-input::placeholder {
    color: var(--muted);
  }
  .quick-input.invalid {
    border: 2px solid var(--danger);
  }
  .quick-help {
    margin: 0;
    font-size: 14px;
    color: var(--danger);
    font-weight: 600;
  }
</style>
