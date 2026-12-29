import assert from "node:assert/strict";
import { test } from "node:test";
import { blockStatus, doneCount, nextBlock, nextInRound, overviewTarget } from "../web/src/logic/flow.ts";
import type { SessionBlock, SessionPlanned, SetLog } from "../web/src/types.ts";

const aSet = { id: "x" } as SetLog;
// One block per entry: true = it has sets.
const blocks = (...withSets: boolean[]): SessionBlock[] =>
  withSets.map((has, i) => ({
    id: `b${i}`,
    position: i + 1,
    type: "straight",
    exercises: [
      { id: `be${i}`, position: 1, exercise: { id: `e${i}`, name: `Übung ${i}`, fields: ["weight", "reps"], archived: false, muscles: { primary: [], secondary: [] } }, note: null, sets: has ? [aSet] : [], last_time: null, planned: null },
    ],
  }));

test("the last block with sets is current, earlier ones with sets are done, the rest open", () => {
  const b = blocks(true, false, true, false);
  assert.deepEqual(
    b.map((_, i) => blockStatus(b, i)),
    ["done", "open", "current", "open"],
  );
  assert.equal(doneCount(b), 1);
});

test("in an ended session every block with sets is done, none is current", () => {
  const b = blocks(true, true, false);
  assert.deepEqual(
    b.map((_, i) => blockStatus(b, i, true)),
    ["done", "done", "open"],
  );
  assert.equal(doneCount(b, true), 2);
});

// One block per entry, its exercises as [logged sets, planned sets]; null = not from a plan.
const plannedBlocks = (...entries: [number, [number, number] | null][][]): SessionBlock[] =>
  entries.map((exercises, i) => ({
    ...blocks(false)[0]!,
    id: `b${i}`,
    type: exercises.length > 1 ? "superset" : "straight",
    exercises: exercises.map(([count, sets], j) => ({
      ...blocks(false)[0]!.exercises[0]!,
      id: `be${i}-${j}`,
      sets: Array.from({ length: count }, () => aSet),
      planned: sets && ({ sets } as SessionPlanned),
    })),
  }));
const statuses = (b: SessionBlock[]) => b.map((_, i) => blockStatus(b, i));

test("a block with all its planned sets is done at once, also as the last one with sets", () => {
  const test1 = plannedBlocks([[1, [1, 1]]], [[0, [1, 1]]]);
  assert.deepEqual(statuses(test1), ["done", "open"]);
  assert.equal(doneCount(test1), 1);
  assert.deepEqual(statuses(plannedBlocks([[1, [2, 2]]])), ["current"]);
  assert.deepEqual(statuses(plannedBlocks([[3, [2, 2]]])), ["done"]);
});

test("optional planned sets keep a block current, an exercise without a plan does too", () => {
  assert.deepEqual(statuses(plannedBlocks([[3, [3, 4]]])), ["current"]);
  assert.deepEqual(statuses(plannedBlocks([[4, null]])), ["current"]);
});

test("a superset is done when every exercise has its planned sets", () => {
  assert.deepEqual(statuses(plannedBlocks([[2, [2, 2]], [1, [2, 2]]])), ["current"]);
  assert.deepEqual(statuses(plannedBlocks([[2, [2, 2]], [2, [2, 2]]])), ["done"]);
  assert.deepEqual(statuses(plannedBlocks([[2, [2, 2]], [2, null]])), ["current"]);
});

test("overview goes on after a finished block: the next one, then skipped ones, else it stays", () => {
  const one: [number, number] = [1, 1];
  assert.equal(overviewTarget(plannedBlocks([[1, one]], [[0, one]]))?.id, "b1");
  assert.equal(overviewTarget(plannedBlocks([[1, one]], [[0, one]], [[1, one]]))?.id, "b1");
  assert.equal(overviewTarget(plannedBlocks([[1, one]], [[1, one]]))?.id, "b1");
  assert.equal(overviewTarget(plannedBlocks([[1, one]], [[0, one]]), true)?.id, "b0");
});

test("overview goes on with the current block, else the first one", () => {
  assert.equal(overviewTarget(blocks(true, true, false))?.id, "b1");
  assert.equal(overviewTarget(blocks(false, false))?.id, "b0");
  assert.equal(overviewTarget([]), null);
});

test("the exercise page goes to the next block in order, none after the last", () => {
  const b = blocks(true, false, false);
  assert.equal(nextBlock(b, "b0")?.id, "b1");
  assert.equal(nextBlock(b, "b2"), null);
  assert.equal(nextBlock(b, "unknown"), null);
});

test("in a superset the next set is due where the fewest sets are", () => {
  const ex = (n: number) => ({ sets: Array.from({ length: n }, () => aSet) });
  assert.equal(nextInRound([ex(2), ex(1)]), 1);
  assert.equal(nextInRound([ex(1), ex(1)]), 0);
  assert.equal(nextInRound([ex(0), ex(0), ex(0)]), 0);
});
