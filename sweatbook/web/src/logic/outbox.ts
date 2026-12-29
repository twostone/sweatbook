import { v4 } from "uuid";
import { VALUE_FIELDS, type Field, type SessionExercise, type SessionTree, type SetInput, type SetLog, type SetValues } from "../types.ts";
import { formatSet } from "./format.ts";

// The changes to sets that the server has not confirmed yet, oldest first. What is shown is always the server's
// session with these on top (applyOperations). Sets get their id here, so sending one twice stores it once.

export type QueuedSet = SetValues & { id: string; is_max: boolean; rpe: number | null; note: string | null };
type ExerciseRef = { id: string; name: string }; // id: the block exercise; the name is for messages
type Base = { id: string; sessionId: string };
export type AddSets = Base & { kind: "add-sets"; exercise: ExerciseRef; sets: QueuedSet[]; queuedAt: string };
// Each part is the round's set for one exercise, complete enough to be sent on its own (see refuse).
export type AddRound = Base & { kind: "add-round"; blockId: string; parts: AddSets[] };
export type UpdateSet = Base & { kind: "update-set"; exercise: ExerciseRef; set: QueuedSet };
export type DeleteSet = Base & { kind: "delete-set"; exercise: ExerciseRef; set: QueuedSet };
export type Operation = AddSets | AddRound | UpdateSet | DeleteSet;

export type Refusal = { operation: Operation; reason: string };
export type Outbox = { operations: Operation[]; refused: Refusal[] };
export const EMPTY_OUTBOX: Outbox = { operations: [], refused: [] };

// uuid falls back to crypto.getRandomValues: crypto.randomUUID is missing on plain http, as HA is often opened at home.
export const newId = (): string => v4();

const queuedSet = (id: string, input: SetInput): QueuedSet => ({
  id,
  weight_kg: input.weight_kg ?? null,
  reps: input.reps ?? null,
  duration_s: input.duration_s ?? null,
  distance_m: input.distance_m ?? null,
  is_max: input.is_max ?? false,
  rpe: input.rpe ?? null,
  note: input.note ?? null,
});
const exerciseRef = (be: SessionExercise): ExerciseRef => ({ id: be.id, name: be.exercise.name });

export const addSets = (sessionId: string, be: SessionExercise, sets: SetInput[]): AddSets => ({
  kind: "add-sets",
  id: newId(),
  sessionId,
  exercise: exerciseRef(be),
  sets: sets.map((set) => queuedSet(newId(), set)),
  queuedAt: new Date().toISOString(),
});
export const addRound = (sessionId: string, blockId: string, sets: { exercise: SessionExercise; set: SetInput }[]): AddRound => ({
  kind: "add-round",
  id: newId(),
  sessionId,
  blockId,
  parts: sets.map(({ exercise, set }) => addSets(sessionId, exercise, [set])),
});
export const updateSet = (sessionId: string, be: SessionExercise, setId: string, set: SetInput): UpdateSet => ({
  kind: "update-set",
  id: newId(),
  sessionId,
  exercise: exerciseRef(be),
  set: queuedSet(setId, set),
});
export const deleteSet = (sessionId: string, be: SessionExercise, set: SetLog): DeleteSet => ({
  kind: "delete-set",
  id: newId(),
  sessionId,
  exercise: exerciseRef(be),
  set: queuedSet(set.id, set),
});

// The block exercises an operation changes.
export const exercisesOf = (operation: Operation): string[] =>
  operation.kind === "add-round" ? operation.parts.map((part) => part.exercise.id) : [operation.exercise.id];

export const touches = (operations: Operation[], blockExerciseId: string): boolean =>
  operations.some((operation) => exercisesOf(operation).includes(blockExerciseId));

function setIdsOf(operation: Operation): string[] {
  if (operation.kind === "add-round") return operation.parts.flatMap(setIdsOf);
  return operation.kind === "add-sets" ? operation.sets.map((set) => set.id) : [operation.set.id];
}
export const unsentSetIds = (operations: Operation[]): Set<string> => new Set(operations.flatMap(setIdsOf));

// --- What is shown

function changeSets(tree: SessionTree, blockExerciseId: string, change: (sets: SetLog[]) => SetLog[]): SessionTree {
  const blocks = tree.blocks.map((block) => ({
    ...block,
    exercises: block.exercises.map((be) => (be.id === blockExerciseId ? { ...be, sets: change(be.sets) } : be)),
  }));
  return { ...tree, blocks };
}

// A set that is already there (the server stored it, but its answer got lost) is not added again.
function appendNew(sets: SetLog[], { sets: added, queuedAt }: AddSets): SetLog[] {
  const next = (sets.at(-1)?.position ?? -1) + 1;
  const missing = added.filter((set) => !sets.some((s) => s.id === set.id));
  return [...sets, ...missing.map((set, i) => ({ ...set, position: next + i, logged_at: queuedAt }))];
}

function applyOperation(tree: SessionTree, operation: Operation): SessionTree {
  switch (operation.kind) {
    case "add-sets":
      return changeSets(tree, operation.exercise.id, (sets) => appendNew(sets, operation));
    case "add-round":
      return operation.parts.reduce(applyOperation, tree);
    case "update-set":
      return changeSets(tree, operation.exercise.id, (sets) => sets.map((s) => (s.id === operation.set.id ? { ...s, ...operation.set } : s)));
    case "delete-set":
      return changeSets(tree, operation.exercise.id, (sets) => sets.filter((s) => s.id !== operation.set.id));
  }
}
export const applyOperations = (tree: SessionTree, operations: Operation[]): SessionTree => operations.reduce(applyOperation, tree);

// --- Changes to the queue

export const enqueue = (box: Outbox, operation: Operation): Outbox => ({ ...box, operations: [...box.operations, operation] });
export const settle = (box: Outbox, id: string): Outbox => ({ ...box, operations: box.operations.filter((o) => o.id !== id) });

// A refused round is first tried exercise by exercise: the superset may have changed since, and one wrong set must not
// cost the others. Anything else is put aside for the user.
export function refuse(box: Outbox, id: string, reason: string): Outbox {
  const operation = box.operations.find((o) => o.id === id);
  if (!operation) return box;
  if (operation.kind === "add-round") return { ...box, operations: box.operations.flatMap((o) => (o === operation ? operation.parts : [o])) };
  return { operations: settle(box, id).operations, refused: [...box.refused, { operation, reason }] };
}

export const dismiss = (box: Outbox, id: string): Outbox => ({ ...box, refused: box.refused.filter((r) => r.operation.id !== id) });
export function requeue(box: Outbox, id: string): Outbox {
  const refusal = box.refused.find((r) => r.operation.id === id);
  return refusal ? enqueue(dismiss(box, id), refusal.operation) : box;
}

const withoutExercise = (operation: Operation, ids: string[]): Operation[] => {
  if (operation.kind !== "add-round") return ids.includes(operation.exercise.id) ? [] : [operation];
  const parts = operation.parts.filter((part) => !ids.includes(part.exercise.id));
  return parts.length ? [{ ...operation, parts }] : [];
};
// The exercises were taken out of the session: their sets are gone on purpose, so they are not sent any more.
export const withoutExercises = (box: Outbox, blockExerciseIds: string[]): Outbox => ({
  ...box,
  operations: box.operations.flatMap((o) => withoutExercise(o, blockExerciseIds)),
});
export const withoutSession = (box: Outbox, sessionId: string): Outbox => ({ ...box, operations: box.operations.filter((o) => o.sessionId !== sessionId) });

// Two tabs share the stored queue. What this tab still holds but the stored queue no longer mentions, the other tab sent.
export function sentElsewhere(mine: Operation[], stored: Outbox): Operation[] {
  const known = unsentSetIds([...stored.operations, ...stored.refused.map((r) => r.operation)]);
  return mine.filter((operation) => !setIdsOf(operation).some((id) => known.has(id)));
}

// --- Texts

export function statusText(operations: Operation[]): string {
  const count = unsentSetIds(operations).size;
  const onlyNew = operations.every((o) => o.kind === "add-sets" || o.kind === "add-round");
  const [one, many] = onlyNew ? ["Satz", "Sätze"] : ["Änderung", "Änderungen"];
  return count === 1 ? `1 ${one} wird noch gesendet` : `${count} ${many} werden noch gesendet`;
}

function describeSet(set: QueuedSet): string {
  const filled: Record<Field, boolean> = {
    weight: set.weight_kg !== null,
    reps: set.reps !== null,
    distance: set.distance_m !== null,
    duration: set.duration_s !== null,
  };
  const fields = (["weight", ...VALUE_FIELDS] as Field[]).filter((field) => filled[field]);
  return formatSet(set, fields) + (set.note ? ` „${set.note}“` : "");
}

// Every value is spelled out: this text is the last place where a refused input can be read.
export function describeRefusal({ operation }: Refusal): string {
  switch (operation.kind) {
    case "add-sets":
      return `${operation.exercise.name}: ${operation.sets.map(describeSet).join(", ")} nicht gespeichert.`;
    case "add-round":
      return operation.parts.map((part) => describeRefusal({ operation: part, reason: "" })).join(" ");
    case "update-set":
      return `${operation.exercise.name}: Änderung auf ${describeSet(operation.set)} nicht gespeichert.`;
    case "delete-set":
      return `${operation.exercise.name}: ${describeSet(operation.set)} nicht gelöscht.`;
  }
}
