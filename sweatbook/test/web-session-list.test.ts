import assert from "node:assert/strict";
import { test } from "node:test";
import { addedBlock, createdSession, withSession } from "../web/src/logic/session-list.ts";
import type { SessionSummary, SessionTree } from "../web/src/types.ts";

const summary = (id: string, started_at: string, ended_at: string | null = started_at, set_count = 1): SessionSummary => ({
  id, title: null, started_at, ended_at, note: null, block_count: 1, set_count,
});
// blocks as lists of [block exercise id, exercise id]
const tree = (id: string, started_at: string, ended_at: string | null, blocks: [string, string][][] = []): SessionTree =>
  ({ id, title: null, started_at, ended_at, note: null, plan: null,
    blocks: blocks.map((b, i) => ({ id: `b${i}`, position: i, type: "straight", exercises: b.map(([be, ex]) => ({ id: be, exercise: { id: ex }, sets: [{}, {}] })) })),
  }) as unknown as SessionTree;

test("a changed session replaces its entry, with the counts of its tree", () => {
  const list = withSession([summary("a", "2026-01-02T10:00:00.000Z", null)], tree("a", "2026-01-02T10:00:00.000Z", "2026-01-02T11:00:00.000Z", [[["be1", "x"]]]), 6);
  assert.deepEqual(list, [{ ...summary("a", "2026-01-02T10:00:00.000Z", "2026-01-02T11:00:00.000Z", 2), block_count: 1 }]);
});

test("a new open session comes first and no other stays open", () => {
  const list = withSession([summary("a", "2026-01-02T10:00:00.000Z", null)], tree("b", "2026-01-03T10:00:00.000Z", null), 6);
  assert.deepEqual(list.map((s) => [s.id, s.ended_at === null]), [["b", true], ["a", false]]);
});

test("the list keeps its order and length: an old session entered afterwards does not push in", () => {
  const list = withSession([summary("a", "2026-01-02T10:00:00.000Z"), summary("b", "2026-01-01T10:00:00.000Z")], tree("c", "2025-12-01T10:00:00.000Z", "2025-12-01T10:00:00.000Z"), 2);
  assert.deepEqual(list.map((s) => s.id), ["a", "b"]);
});

test("a start whose answer was lost is found as the new, empty, open session", () => {
  const known = new Set(["old"]);
  const old = summary("old", "2026-01-02T09:00:00.000Z", null, 0);
  const fresh = summary("new", "2026-01-02T10:00:00.000Z", null, 0);
  assert.equal(createdSession([fresh, old], known)?.id, "new");
  assert.equal(createdSession([old], known), null, "the one open before is not it");
  assert.equal(createdSession([summary("x", "2026-01-02T10:00:00.000Z", null, 3)], known), null, "one with sets is not it");
});

test("a session entered afterwards is found by its start time, however it is written", () => {
  const list = [summary("a", "2026-01-02T10:00:00.000Z", undefined, 0), summary("b", "2026-01-01T10:00:00.000Z", undefined, 0)];
  assert.equal(createdSession(list, new Set(), "2026-01-01T11:00:00+01:00")?.id, "b");
  assert.equal(createdSession(list, new Set(), "2026-01-05T10:00:00.000Z"), null);
});

test("the block an exercise was added to is the one with a new entry of it", () => {
  const before = tree("s", "2026-01-02T10:00:00.000Z", null, [[["be1", "bench"]]]);
  assert.equal(addedBlock(before, before, "bench"), null, "it was there before");
  const newBlock = tree("s", "2026-01-02T10:00:00.000Z", null, [[["be1", "bench"]], [["be2", "bench"]]]);
  assert.equal(addedBlock(before, newBlock, "bench")?.id, "b1");
  assert.equal(addedBlock(before, newBlock, "squat"), null);
  const superset = tree("s", "2026-01-02T10:00:00.000Z", null, [[["be1", "bench"], ["be2", "row"]]]);
  assert.equal(addedBlock(before, superset, "row")?.id, "b0");
});
