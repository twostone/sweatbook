<script lang="ts">
  import Icon from "./Icon.svelte";
  import RpePicker from "./RpePicker.svelte";
  import { rowFields, type RowField, type RowText } from "./logic/set-row";
  import { durationInput } from "./logic/numbers";
  import { fieldName } from "./drafts";
  import type { Field } from "./types";

  // One set as a row of big fields. Used for logged sets and for the "next set" row (draft); the owner decides what a
  // change means (save the set, or keep the draft).
  let {
    fields: exerciseFields,
    index,
    label,
    text = $bindable(),
    isMax = $bindable(),
    rpe = $bindable(),
    note = $bindable(),
    draft = false,
    due = false,
    invalid = null,
    unsaved = false,
    unsent = false,
    onchange,
    oninput,
    ondelete,
  }: {
    fields: readonly Field[]; // the exercise's fields
    index: string; // shown number, "1", "2", … or "+" for the draft row
    label: string; // for screen readers, e.g. "A1 Satz 2"
    text: RowText;
    isMax: boolean;
    rpe: number | null; // null = not rated
    note: string;
    draft?: boolean; // the "next set" row, not yet logged
    due?: boolean; // the draft row to fill next (highlighted)
    invalid?: RowField | null;
    unsaved?: boolean; // the typed values differ from the saved ones (left before the change was complete)
    unsent?: boolean; // saved on the phone, the server has not confirmed it yet
    onchange: () => void; // a value is complete (field left, MAX or RPE tapped)
    oninput?: () => void; // every keystroke, for keeping drafts
    ondelete?: () => void;
  } = $props();

  // What is unfolded below the row: the RPE steps, or the rarely used rest (MAX, note, "delete").
  let open = $state<"rpe" | "details" | null>(null);
  const toggle = (part: "rpe" | "details") => (open = open === part ? null : part);
  const fields = $derived(rowFields(exerciseFields));
  function pickRpe(value: number | null) {
    rpe = value;
    open = null;
    onchange();
  }
  const placeholder: Record<RowField, string> = { kg: "KG", reps: "–", dist: "m", time: "0:00" };
</script>

<div class="row set-grid" class:draft class:due class:dense={fields.length === 3} class:denser={fields.length >= 4} style:--fields={fields.length}>
  <span class="idx" class:unsent aria-hidden="true">{index}</span>
  {#if unsent}<span class="sr-only">{label}: noch nicht gesendet</span>{/if}
  {#each fields as field (field)}
    <input
      class="num"
      class:invalid={invalid === field}
      aria-label="{label} {fieldName(field)}{field === 'kg' ? ' (leer = Körpergewicht)' : ''}"
      aria-invalid={invalid === field}
      inputmode={field === "kg" ? "decimal" : "numeric"}
      autocomplete="off"
      placeholder={placeholder[field]}
      value={text[field]}
      onfocus={(e) => e.currentTarget.select()}
      oninput={(e) => {
        const value = e.currentTarget.value;
        text[field] = field === "time" ? durationInput(value) : value;
        if (field === "time") e.currentTarget.value = text.time;
        oninput?.();
      }}
      onchange={onchange}
    />
  {/each}
  <button
    type="button"
    class="toggle rpe"
    class:rated={rpe !== null}
    aria-expanded={open === "rpe"}
    aria-label="{label} RPE {rpe ?? 'nicht bewertet'}"
    onclick={() => toggle("rpe")}>{rpe ?? "–"}</button
  >
  <button type="button" class="icon-btn note-btn" class:has-note={note || isMax} aria-expanded={open === "details"} aria-label="MAX und Notiz zu {label}" onclick={() => toggle("details")}>
    <Icon name="note" size={20} />
  </button>
</div>
{#if unsaved}
  <p class="unsaved">Nicht gespeichert. <button type="button" class="link-btn" onclick={onchange}>Speichern</button></p>
{/if}
{#if open === "rpe"}
  <RpePicker value={rpe} {label} onpick={pickRpe} />
{/if}
{#if open === "details"}
  <div class="note-edit">
    <button
      type="button"
      class="toggle max"
      aria-pressed={isMax}
      aria-label="{label} als Max-Satz"
      onclick={() => {
        isMax = !isMax;
        onchange();
      }}>MAX</button
    >
    <input class="field" aria-label="Notiz zu {label}" placeholder="Notiz, z. B. Assistenz" bind:value={note} {oninput} {onchange} />
    {#if ondelete}
      <button type="button" class="btn danger" onclick={ondelete}>Satz löschen</button>
    {/if}
  </div>
{:else if isMax || note}
  <p class="details">
    {#if isMax}<span class="max-text">MAX</span>{/if}
    {#if note}<span class="note-text">„{note}“</span>{/if}
  </p>
{/if}

<style>
  .row {
    align-items: center;
  }
  /* Three or four fields (kg, distance, time …) share the width of two: smaller digits so "12:30" still fits. */
  .dense .num {
    font-size: 20px;
  }
  .denser .num {
    font-size: 17px;
  }
  .idx {
    font: 800 22px var(--display);
    color: var(--muted);
    text-align: center;
  }
  /* A ring of dots around the number, late like OutboxStatus: a server that answers normally never makes it flash. */
  .idx.unsent {
    margin: 0 -3px;
    font-size: 18px;
    line-height: 26px;
    border: 2px dotted var(--accent-ink);
    border-radius: 50%;
    animation: mark-unsent 0.2s 1.5s backwards;
  }
  @keyframes mark-unsent {
    from {
      border-color: transparent;
    }
  }
  .num {
    width: 100%;
    min-width: 0;
    height: var(--field-h);
    border: 1.5px solid var(--line);
    border-radius: var(--radius-field);
    background: var(--field);
    font: 800 30px/1 var(--display);
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .num::placeholder {
    color: var(--muted);
    opacity: 0.6;
  }
  .draft .num {
    border-style: dashed;
    background: var(--surface);
  }
  .due .num {
    border: 2px solid var(--accent-ink);
  }
  .due .idx {
    color: var(--accent-ink);
  }
  .num.invalid {
    border: 2px solid var(--danger);
  }
  .toggle {
    height: var(--field-h);
    border: 1.5px solid var(--line-strong);
    border-radius: var(--radius-field);
    background: transparent;
    color: var(--muted);
    font: 800 15px var(--display);
    letter-spacing: 0.06em;
  }
  .rpe {
    padding: 0;
    font-size: 24px;
  }
  .max {
    flex: none;
    width: 56px;
    height: auto;
    min-height: var(--tap);
  }
  .rpe[aria-expanded="true"] {
    border-color: var(--accent-ink);
  }
  .rpe.rated,
  .max[aria-pressed="true"] {
    background: var(--accent);
    border-color: var(--accent-ink);
    color: var(--on-accent);
  }
  .note-btn {
    color: var(--muted);
    border-radius: var(--radius-field);
  }
  .note-btn.has-note {
    color: var(--accent-ink);
  }
  .details,
  .unsaved {
    margin: -2px 0 0 30px;
    font-size: 14px;
    color: var(--muted);
  }
  .details {
    display: flex;
    gap: 8px;
  }
  .max-text {
    font-weight: 700;
    white-space: nowrap;
  }
  .note-text {
    min-width: 0;
    overflow-wrap: anywhere;
    font-style: italic;
  }
  .unsaved {
    color: var(--danger);
    font-weight: 600;
  }
  .note-edit {
    margin-left: 30px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .note-edit .field {
    flex: 1 1 160px; /* room to read a note: "Satz löschen" wraps below on a phone */
    min-width: 0;
  }
</style>
