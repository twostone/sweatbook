import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.ts";
import { addWeek, createProgram, duplicateProgram, getProgram, joinProgram, startPlannedSession, updatePlannedSession, updateProgram } from "../src/data/programs.ts";
import { importProgram, importWeeks, type WeeksFile } from "../src/data/import.ts";
import { InvalidError, NotFoundError } from "../src/data/common.ts";
import { listExercises } from "../src/data/exercises.ts";
import { getSession } from "../src/data/sessions.ts";
import { addSets } from "../src/data/sets.ts";
import { createToken } from "../src/data/tokens.ts";
import { resolveUser } from "../src/data/users.ts";
import { openDb } from "../src/db.ts";

const exercises: WeeksFile["exercises"] = [{ key: "sq", name: "Kniebeuge", fields: ["weight", "reps"] }];
const line = (reps: number) => ({ exercise: "sq", sets: [3, 3] as [number, number], reps: [reps, reps] as [number, number] });
const week = (number: number, labels: string[], reps: number, phase = "Alt") => ({ number, phase, sessions: labels.map((label) => ({ label, items: [line(reps)] })) });
const START = "2026-10-26";

// A shared program with weeks 1-3 (A and B, 5 reps each); Ben has joined.
function setup() {
  const db = openDb(":memory:");
  const anna = resolveUser(db, "ha-anna", null).id;
  const ben = resolveUser(db, "ha-ben", null).id;
  const weeks = [1, 2, 3].map((n) => week(n, ["A", "B"], 5));
  const { id } = importProgram(db, anna, { program: { name: "Plan", start_date: START }, exercises, weeks }).program;
  updateProgram(db, anna, id, { shared: true });
  joinProgram(db, ben, id, START);
  const plan = (user = anna) => getProgram(db, user, id);
  const unit = (n: number, label: string, user = anna) => plan(user).weeks.find((w) => w.number === n)!.sessions.find((s) => s.label === label)!;
  const train = (user: string, plannedId: string, withSets = true) => {
    const session = startPlannedSession(db, user, plannedId, {});
    if (withSets) addSets(db, user, session.blocks[0]!.exercises[0]!.id, [{ weight_kg: 50, reps: 5 }]);
    return session.id;
  };
  return { db, anna, ben, id, plan, unit, train };
}
const actions = (r: ReturnType<typeof importWeeks>) => r.weeks.map((w) => [w.number, w.action, ...w.sessions.map((s) => `${s.label} ${s.action} ${s.lines_before}>${s.lines_after}`)]);

test("import weeks: replaces, adds and removes; other weeks stay as they are", () => {
  const { db, anna, id, plan, unit } = setup();
  const [w1, w2] = plan().weeks;
  const idA = unit(3, "A").id;
  const next = { ...week(3, ["C", "A"], 8, "Neu"), deload: true };
  next.sessions[1]!.items.push(line(9));
  const result = importWeeks(db, anna, id, { exercises, weeks: [week(5, ["A"], 2, "Neu"), next] });
  assert.deepEqual(actions(result), [
    [3, "replaced", "C created 0>1", "A replaced 1>2", "B removed 1>0"],
    [5, "created", "A created 0>1"],
  ]);
  const p = plan();
  assert.deepEqual([p.weeks[0], p.weeks[1]], [w1, w2]);
  const w3 = p.weeks[2]!;
  assert.deepEqual([w3.phase, w3.deload, w3.sessions.map((s) => s.label)], ["Neu", true, ["C", "A"]]);
  assert.equal(w3.sessions[1]!.id, idA);
  assert.deepEqual(w3.sessions[1]!.items.map((i) => i.reps), [[8, 8], [9, 9]]);
  assert.deepEqual(p.phases.map((x) => x.name), ["Alt", "Neu"]);
  // a phase without weeks goes
  importWeeks(db, anna, id, { exercises, weeks: [1, 2].map((n) => week(n, ["A"], 5, "Neu")) });
  assert.deepEqual(plan().phases.map((x) => x.name), ["Neu"]);
});

test("import weeks: what any participant trained or started stays, also when the new week lacks it", () => {
  const { db, anna, ben, id, unit, train } = setup();
  train(anna, unit(1, "A").id);
  train(ben, unit(2, "A").id);
  const running = train(ben, unit(3, "B").id, false);
  const result = importWeeks(db, anna, id, { exercises, weeks: [week(1, ["A", "B"], 8), week(2, ["B"], 8), week(3, ["A", "B"], 8)] });
  assert.deepEqual(actions(result), [
    [1, "replaced", "A kept 1>1", "B replaced 1>1"],
    [2, "replaced", "B replaced 1>1", "A kept 1>1"],
    [3, "replaced", "A replaced 1>1", "B kept 1>1"],
  ]);
  const reps = (n: number, label: string) => unit(n, label).items[0]!.reps![0];
  assert.deepEqual([reps(1, "A"), reps(1, "B"), reps(2, "A"), reps(3, "A"), reps(3, "B")], [5, 8, 5, 8, 5]);
  assert.deepEqual([unit(1, "A").state, unit(2, "A", ben).state], ["done", "done"]);
  assert.deepEqual(getSession(db, ben, running).blocks[0]!.exercises[0]!.planned!.reps, [5, 5]);
});

test("import weeks: training a copy inherited protects the planned session of the copy", () => {
  const { db, anna, id, unit, train } = setup();
  train(anna, unit(1, "A").id);
  const copy = duplicateProgram(db, anna, id, { name: "Kopie", start_date: START, start_planned_session_id: unit(2, "A").id });
  const result = importWeeks(db, anna, copy.id, { exercises, weeks: [week(1, ["A", "B"], 8)] });
  assert.deepEqual(actions(result), [[1, "replaced", "A kept 1>1", "B replaced 1>1"]]);
  assert.equal(result.program.weeks[0]!.sessions[0]!.state, "done");
});

test("import weeks: skipped planned sessions stay skipped for the one who skipped them", () => {
  const { db, anna, ben, id, unit } = setup();
  updatePlannedSession(db, ben, unit(2, "A").id, { skipped: true, skip_note: "krank" });
  importWeeks(db, anna, id, { exercises, weeks: [week(2, ["A"], 8)] });
  assert.deepEqual([unit(2, "A", ben).state, unit(2, "A", ben).skip_note, unit(2, "A").state], ["skipped", "krank", "open"]);
  assert.deepEqual(unit(2, "A", ben).items[0]!.reps, [8, 8]);
});

test("import weeks: a dry run and a mistake in the last line change nothing", () => {
  const { db, anna, id, plan } = setup();
  const before = plan();
  const more: WeeksFile["exercises"] = [...exercises, { key: "new", name: "Rudern", fields: ["weight", "reps"] }];
  const weeks: WeeksFile["weeks"] = [week(2, ["A"], 8), { number: 4, sessions: [{ label: "A", items: [{ exercise: "new", reps: [5, 5] }] }] }];
  const dry = importWeeks(db, anna, id, { exercises: more, weeks }, true);
  assert.deepEqual([dry.new_exercises, dry.program.weeks.length], [["Rudern"], 4]);
  assert.deepEqual(plan(), before);
  const broken = [...weeks, { number: 6, sessions: [{ label: "A", items: [line(5), { exercise: "sq", duration_s: [5, 5] as [number, number] }] }] }];
  assert.throws(() => importWeeks(db, anna, id, { exercises: more, weeks: broken }), /week 6 A, line 2: duration_s not allowed/);
  assert.deepEqual(plan(), before);
  assert.equal(listExercises(db, anna).length, 1);
});

test("import weeks: a week or label given twice and a foreign program are refused", () => {
  const { db, anna, ben, id } = setup();
  const into = (user: string, programId: string, weeks: WeeksFile["weeks"]) => () => importWeeks(db, user, programId, { exercises, weeks });
  assert.throws(into(anna, id, [week(2, ["A"], 5), week(2, ["B"], 5)]), /number 2 twice/);
  assert.throws(into(anna, id, [week(2, ["A", "a"], 5)]), InvalidError);
  const own = createProgram(db, anna, { name: "Privat", start_date: START });
  addWeek(db, anna, own.id, {});
  assert.throws(into(ben, own.id, [week(1, ["A"], 5)]), NotFoundError);
  into(ben, id, [week(3, ["A"], 7)])(); // a participant may edit the shared plan, as with the other plan tools
});

test("import weeks: the MCP tool reports compactly and needs a write token", async () => {
  const { db, anna, id, plan } = setup();
  const app = createApp(db, { mcpEnabled: true });
  const call = async (scope: "read" | "write", args: object) => {
    const { token } = createToken(db, anna, { name: scope, scope });
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "import_weeks", arguments: args } });
    return (await app.request("/mcp", { method: "POST", headers, body })).json() as Promise<any>;
  };
  const args = { program_id: id, exercises, weeks: [week(3, ["A"], 8)] };
  const before = plan();
  const dry = (await call("write", { ...args, dry_run: true })).result.structuredContent;
  assert.deepEqual([dry.dry_run, dry.program.progress.total, dry.weeks[0].sessions.map((s: any) => s.action)], [true, 5, ["replaced", "removed"]]);
  assert.deepEqual(plan(), before);
  assert.equal((await call("write", args)).result.structuredContent.dry_run, false);
  assert.equal(plan().total, 5);
  const refused = await call("read", args);
  assert.ok(refused.error || refused.result.isError);
});
