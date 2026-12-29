import assert from "node:assert/strict";
import { test } from "node:test";
import * as z from "zod";
import {
  addRound,
  addSets,
  applyOperations,
  deleteSet,
  describeRefusal,
  EMPTY_OUTBOX,
  exercisesOf,
  newId,
  refuse,
  requeue,
  sentElsewhere,
  settle,
  statusText,
  unsentSetIds,
  updateSet,
  withoutExercises,
  withoutSession,
  type Operation,
  type Outbox,
} from "../web/src/logic/outbox.ts";
import type { SessionExercise, SessionTree, SetInput, SetLog } from "../web/src/types.ts";

const log = (id: string, reps: number, position = 0): SetLog => ({
  id,
  position,
  weight_kg: 100,
  reps,
  duration_s: null,
  distance_m: null,
  is_max: false,
  rpe: null,
  note: null,
  logged_at: "2026-12-23T10:00:00.000Z",
});

const exercise = (id: string, name: string, sets: SetLog[] = []): SessionExercise => ({
  id,
  position: 0,
  exercise: { id: `ex-${id}`, name, fields: ["weight", "reps"], archived: false, muscles: { primary: [], secondary: [] } },
  note: null,
  sets,
  last_time: null,
  planned: null,
});

const tree = (...exercises: SessionExercise[]): SessionTree => ({
  id: "s1",
  title: null,
  started_at: "2026-12-23T09:00:00.000Z",
  ended_at: null,
  note: null,
  plan: null,
  blocks: [{ id: "b1", position: 0, type: exercises.length > 1 ? "superset" : "straight", exercises }],
});

const input = (reps: number): SetInput => ({ weight_kg: 100, reps, duration_s: null, distance_m: null, is_max: false, rpe: null, note: null });
const queued = (...operations: Operation[]): Outbox => ({ operations, refused: [] });
const reps = (t: SessionTree, index = 0) => t.blocks[0]!.exercises[index]!.sets.map((s) => s.reps);
const a = exercise("a", "Kniebeuge");
const b = exercise("b", "Klimmzüge");

test("ids are v4 uuids the server accepts, also without crypto.randomUUID (plain http)", () => {
  const secure = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
  Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
  try {
    const ids = [newId(), newId()];
    for (const id of ids) assert.ok(z.uuid({ version: "v4" }).safeParse(id).success, id);
    assert.notEqual(ids[0], ids[1]);
  } finally {
    if (secure) Object.defineProperty(crypto, "randomUUID", secure);
    else delete (crypto as { randomUUID?: unknown }).randomUUID;
  }
});

test("overlay: queued sets follow the server's, in order, and the server tree stays as it is", () => {
  const server = tree(exercise("a", "Kniebeuge", [log("x", 5)]));
  const shown = applyOperations(server, [addSets("s1", a, [input(6), input(7)]), addSets("s1", a, [input(8)])]);
  assert.deepEqual(reps(shown), [5, 6, 7, 8]);
  assert.deepEqual(shown.blocks[0]!.exercises[0]!.sets.map((s) => s.position), [0, 1, 2, 3]);
  assert.deepEqual(reps(server), [5]);
});

test("overlay: a set the server already has (its answer was lost) shows once", () => {
  const add = addSets("s1", a, [input(5), input(6)]);
  const server = tree(exercise("a", "Kniebeuge", [log(add.sets[0]!.id, 5)]));
  assert.deepEqual(reps(applyOperations(server, [add])), [5, 6]);
});

test("overlay: changes and deletions of stored and of unsent sets", () => {
  const server = tree(exercise("a", "Kniebeuge", [log("x", 5), log("y", 5, 1)]));
  const add = addSets("s1", a, [input(6), input(7)]);
  const [first, second] = add.sets;
  const shown = applyOperations(server, [
    add,
    updateSet("s1", a, "x", input(9)),
    updateSet("s1", a, first!.id, input(10)),
    deleteSet("s1", a, { ...log(second!.id, 7) }),
    deleteSet("s1", a, log("y", 5)),
  ]);
  assert.deepEqual(reps(shown), [9, 10]);
});

test("overlay: a round adds one set to each exercise; what is not in the tree is left alone", () => {
  const round = addRound("s1", "b1", [
    { exercise: a, set: input(5) },
    { exercise: b, set: input(8) },
  ]);
  const shown = applyOperations(tree(a, b), [round, addSets("s1", exercise("gone", "Weg"), [input(1)])]);
  assert.deepEqual([reps(shown, 0), reps(shown, 1)], [[5], [8]]);
});

test("settle takes out exactly the operation that was answered", () => {
  const [one, two] = [addSets("s1", a, [input(1)]), addSets("s1", a, [input(2)])];
  assert.deepEqual(settle(queued(one, two), one.id).operations, [two]);
  assert.deepEqual(settle(queued(two), one.id).operations, [two]);
});

test("refuse: the operation leaves the queue but is kept with its reason", () => {
  const [one, two] = [addSets("s1", a, [input(1)]), addSets("s1", a, [input(2)])];
  const after = refuse(queued(one, two), one.id, "Eingabe ungültig.");
  assert.deepEqual(after.operations, [two]);
  assert.deepEqual(after.refused, [{ operation: one, reason: "Eingabe ungültig." }]);
  assert.deepEqual(requeue(after, one.id), { operations: [two, one], refused: [] });
});

test("refuse: a refused round is tried exercise by exercise first (the superset may have changed)", () => {
  const later = addSets("s1", a, [input(1)]);
  const round = addRound("s1", "b1", [
    { exercise: a, set: input(5) },
    { exercise: b, set: input(8) },
  ]);
  const after = refuse(queued(round, later), round.id, "Eingabe ungültig.");
  assert.deepEqual(after.refused, []);
  assert.deepEqual(after.operations, [...round.parts, later]);
  assert.deepEqual([...unsentSetIds(after.operations)].slice(0, 2), round.parts.map((p) => p.sets[0]!.id), "same set ids");
});

test("refuse: an operation dropped in the meantime is not reported", () => {
  assert.deepEqual(refuse(EMPTY_OUTBOX, "x", "Nicht gefunden."), EMPTY_OUTBOX);
});

test("deleting an exercise or block drops its operations; a round keeps its other sets", () => {
  const round = addRound("s1", "b1", [
    { exercise: a, set: input(5) },
    { exercise: b, set: input(8) },
  ]);
  const operations = [round, updateSet("s1", a, "x", input(1)), addSets("s1", b, [input(2)])];
  const left = withoutExercises(queued(...operations), ["a"]).operations;
  assert.deepEqual(left.map(exercisesOf), [["b"], ["b"]]);
  assert.deepEqual(withoutExercises(queued(...operations), ["a", "b"]).operations, []);
});

test("deleting a session drops its operations only", () => {
  const other = addSets("s2", a, [input(5)]);
  assert.deepEqual(withoutSession(queued(addSets("s1", a, [input(5)]), other), "s1").operations, [other]);
});

test("another tab sent what is missing in the stored queue, unless it was refused or split there", () => {
  const [sent, refused, waiting] = [1, 2, 3].map((n) => addSets("s1", a, [input(n)])) as [Operation, Operation, Operation];
  const round = addRound("s1", "b1", [{ exercise: a, set: input(5) }]);
  const mine = [sent, refused, waiting, round];
  const stored: Outbox = { operations: [waiting, ...round.parts], refused: [{ operation: refused, reason: "" }] };
  assert.deepEqual(sentElsewhere(mine, stored), [sent]);
});

test("status text counts sets, and changes when something else waits too", () => {
  const add = addSets("s1", a, [input(1), input(2)]);
  assert.equal(statusText([addSets("s1", a, [input(1)])]), "1 Satz wird noch gesendet");
  assert.equal(statusText([add]), "2 Sätze werden noch gesendet");
  assert.equal(statusText([updateSet("s1", a, "x", input(1))]), "1 Änderung wird noch gesendet");
  assert.equal(statusText([add, deleteSet("s1", a, log("x", 5))]), "3 Änderungen werden noch gesendet");
});

test("a refusal names the exercise, every typed value and the note", () => {
  const add = addSets("s1", a, [{ ...input(5), note: "tief" }, { ...input(6), is_max: true }]);
  const text = (operation: Operation) => describeRefusal({ operation, reason: "" });
  assert.equal(text(add), "Kniebeuge: 100 kg × 5 „tief“, 100 kg × 6 MAX nicht gespeichert.");
  assert.equal(text(updateSet("s1", a, "x", input(8))), "Kniebeuge: Änderung auf 100 kg × 8 nicht gespeichert.");
  assert.equal(text(deleteSet("s1", a, log("x", 5))), "Kniebeuge: 100 kg × 5 nicht gelöscht.");
});
