import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { pullup, sessionWith, setup, squat } from "./helpers.ts";

// Sets may carry an id made by the client, so a request whose answer got lost can simply be sent again.

async function superset() {
  const { call, as } = setup();
  const s = (await call("POST", "/api/exercises", squat)).json;
  const p = (await call("POST", "/api/exercises", pullup)).json;
  let tree = await sessionWith(call, [s.id]);
  tree = (await call("POST", `/api/blocks/${tree.blocks[0].id}/exercises`, { exercise_id: p.id })).json;
  const [a1, a2] = tree.blocks[0].exercises.map((e: any) => e.id) as [string, string];
  const setsOf = async (index: number) => (await call("GET", `/api/sessions/${tree.id}`)).json.blocks[0].exercises[index].sets;
  return { call, as, exerciseId: s.id as string, sessionId: tree.id as string, blockId: tree.blocks[0].id as string, a1, a2, setsOf };
}

test("sets: the client's id is kept, and the same request again answers with the stored sets", async () => {
  const { call, a1, setsOf } = await superset();
  const body = { sets: [1, 2].map(() => ({ id: randomUUID(), weight_kg: 100, reps: 5 })) };
  const first = await call("POST", `/api/block-exercises/${a1}/sets`, body);
  assert.equal(first.status, 201);
  assert.deepEqual(first.json.map((s: any) => s.id), body.sets.map((s) => s.id));
  const again = await call("POST", `/api/block-exercises/${a1}/sets`, body);
  assert.equal(again.status, 201);
  assert.deepEqual(again.json, first.json);
  assert.deepEqual(await setsOf(0), first.json);
});

test("sets: a replay answers with the set as it is now, not as it was sent", async () => {
  const { call, a1 } = await superset();
  const id = randomUUID();
  await call("POST", `/api/block-exercises/${a1}/sets`, { sets: [{ id, reps: 5 }] });
  await call("PATCH", `/api/sets/${id}`, { reps: 8 });
  const again = await call("POST", `/api/block-exercises/${a1}/sets`, { sets: [{ id, reps: 5 }] });
  assert.equal(again.json[0].reps, 8);
});

test("sets: known and new ids together create only the new ones", async () => {
  const { call, a1, setsOf } = await superset();
  const known = { id: randomUUID(), reps: 5 };
  await call("POST", `/api/block-exercises/${a1}/sets`, { sets: [known] });
  const fresh = { id: randomUUID(), reps: 6 };
  const mixed = await call("POST", `/api/block-exercises/${a1}/sets`, { sets: [known, fresh, { reps: 7 }] });
  assert.equal(mixed.status, 201);
  assert.deepEqual(mixed.json.map((s: any) => s.reps), [5, 6, 7]);
  assert.deepEqual((await setsOf(0)).map((s: any) => s.reps), [5, 6, 7]);
});

test("sets: an id used elsewhere is refused, tells nothing and changes nothing", async () => {
  const { call, as, a1, a2, exerciseId, setsOf } = await superset();
  const id = randomUUID();
  await call("POST", `/api/block-exercises/${a1}/sets`, { sets: [{ id, weight_kg: 100, reps: 5 }] });
  const otherExercise = await call("POST", `/api/block-exercises/${a2}/sets`, { sets: [{ reps: 1 }, { id, reps: 9 }] });
  assert.equal(otherExercise.status, 409);
  assert.deepEqual(await setsOf(1), [], "all or none");

  const stranger = as("ha-user-2");
  const theirs = (await sessionWith(stranger, [exerciseId])).blocks[0].exercises[0].id;
  const foreign = await stranger("POST", `/api/block-exercises/${theirs}/sets`, { sets: [{ id, reps: 9 }] });
  assert.equal(foreign.status, 409);
  assert.deepEqual(foreign.json, { error: "set id taken" });
  assert.deepEqual((await setsOf(0)).map((s: any) => [s.id, s.reps]), [[id, 5]]);
});

test("sets: the same id twice in one request, or no uuid, is refused", async () => {
  const { call, a1, setsOf } = await superset();
  const id = randomUUID();
  assert.equal((await call("POST", `/api/block-exercises/${a1}/sets`, { sets: [{ id, reps: 5 }, { id, reps: 6 }] })).status, 400);
  assert.equal((await call("POST", `/api/block-exercises/${a1}/sets`, { sets: [{ id: "1", reps: 5 }] })).status, 400);
  assert.deepEqual(await setsOf(0), []);
});

test("rounds: the same round again creates nothing, a new one with one known id only what is missing", async () => {
  const { call, blockId, a1, a2, setsOf } = await superset();
  const round = { sets: [a1, a2].map((be, i) => ({ id: randomUUID(), block_exercise_id: be, reps: 5 + i })) };
  const first = await call("POST", `/api/blocks/${blockId}/rounds`, round);
  assert.equal(first.status, 201);
  const again = await call("POST", `/api/blocks/${blockId}/rounds`, round);
  assert.equal(again.status, 201);
  assert.deepEqual(again.json, first.json);

  const mixed = { sets: [round.sets[0], { id: randomUUID(), block_exercise_id: a2, reps: 9 }] };
  assert.equal((await call("POST", `/api/blocks/${blockId}/rounds`, mixed)).status, 201);
  assert.deepEqual((await setsOf(0)).map((s: any) => s.reps), [5]);
  assert.deepEqual((await setsOf(1)).map((s: any) => s.reps), [6, 9]);
});

test("rounds: an id used on another exercise is refused, all or none", async () => {
  const { call, blockId, a1, a2, setsOf } = await superset();
  const id = randomUUID();
  await call("POST", `/api/block-exercises/${a1}/sets`, { sets: [{ id, reps: 5 }] });
  const swapped = { sets: [{ block_exercise_id: a1, reps: 1 }, { id, block_exercise_id: a2, reps: 2 }] };
  assert.equal((await call("POST", `/api/blocks/${blockId}/rounds`, swapped)).status, 409);
  assert.deepEqual([(await setsOf(0)).length, (await setsOf(1)).length], [1, 0]);
});
