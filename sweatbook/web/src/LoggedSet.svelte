<script lang="ts">
  import { untrack } from "svelte";
  import SetRow from "./SetRow.svelte";
  import { restoreRow, rowFromValues, valuesFromRow, type RowField, type RowText } from "./logic/set-row";
  import * as storage from "./storage";
  import { deleteSet, updateSet } from "./store.svelte";
  import type { SessionExercise, SetLog } from "./types";

  // A logged set, editable in place. A complete change goes to the outbox at once; what is still being typed (or wrong)
  // is kept in localStorage, so a reload does not lose it.
  let { set, be, index, label, unsent }: { set: SetLog; be: SessionExercise; index: number; label: string; unsent: boolean } = $props();

  type Edit = RowText & { is_max: boolean; rpe: number | null; note: string };
  const editOf = (s: SetLog): Edit => ({ ...rowFromValues(s), is_max: s.is_max, rpe: s.rpe ?? null, note: s.note ?? "" });
  const sameEdit = (a: Edit, b: Edit) => (Object.keys(a) as (keyof Edit)[]).every((field) => a[field] === b[field]);

  // The row is keyed by the set id, so its text starts from the set (or an edit left unfinished) once and then follows typing.
  let seen = untrack(() => editOf(set));
  const key = `row:edit:${untrack(() => set.id)}`;
  const start = restoreRow(storage.load<Edit>(key), seen);
  let text = $state<RowText>({ kg: start.kg, reps: start.reps, dist: start.dist, time: start.time });
  let isMax = $state(start.is_max);
  let rpe = $state(start.rpe);
  let note = $state(start.note);
  let invalid = $state<RowField | null>(null);
  let unsaved = $state(!sameEdit(start, seen));

  // The set itself changed (sent and tidied up, refused and taken back, or loaded anew): the row follows.
  $effect(() => {
    const now = editOf(set);
    if (sameEdit(now, seen)) return;
    seen = now;
    ({ is_max: isMax, rpe, note, ...text } = now);
  });

  const keepEdit = () => storage.save(key, { ...$state.snapshot(text), is_max: isMax, rpe, note });

  function save() {
    const parsed = valuesFromRow(text, be.exercise.fields);
    invalid = parsed.ok ? null : parsed.field;
    if (!parsed.ok) {
      keepEdit();
      return;
    }
    updateSet(be, set.id, { ...parsed.values, is_max: isMax, rpe, note: note.trim() || null });
    unsaved = false;
    storage.remove(key);
  }

  function removeSet() {
    deleteSet(be, set);
    storage.remove(key);
  }
</script>

<SetRow
  fields={be.exercise.fields}
  index={String(index)}
  {label}
  bind:text
  bind:isMax
  bind:rpe
  bind:note
  {invalid}
  {unsaved}
  {unsent}
  onchange={save}
  oninput={keepEdit}
  ondelete={removeSet}
/>
