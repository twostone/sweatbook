import assert from "node:assert/strict";
import { test } from "node:test";
import { PROGRAM_NAME_MAX, cardLine, copyName, copyStartDate, currentWeek, outlineOf, joinStartDate, findPlanned, formatPlanLine, clusterProgress, formatRange, groupWeeksByPhase, setProgress, weekDates } from "../web/src/logic/plan.ts";
import type { PlanItem, PlanWeek, SessionExercise } from "../web/src/types.ts";

const item = (over: Partial<PlanItem>): PlanItem => ({
  id: "i",
  position: 0,
  exercise: { id: "e", name: "Bankziehen", fields: ["weight", "reps"] },
  label: null,
  sets: null,
  reps: null,
  distance_m: null,
  duration_s: null,
  to_max: false,
  load_kg: null,
  load_kg_female: null,
  load_pct: null,
  load_ref: null,
  weight_kg: null,
  test_kind: null,
  rest: null,
  note: null,
  ...over,
});

test("formatRange: a fixed number or min–max", () => {
  assert.equal(formatRange([5, 5]), "5");
  assert.equal(formatRange([3, 5]), "3–5");
});

test("formatPlanLine: sets × target @ load", () => {
  assert.equal(formatPlanLine(item({ sets: [4, 4], reps: [3, 5], load_pct: 85, weight_kg: 97.5 })), "4 × 3–5 @ 85 % = 97,5 kg");
  assert.equal(formatPlanLine(item({ sets: [5, 5], to_max: true, load_kg: 45, weight_kg: 45 })), "5 × max @ 45 kg");
  assert.equal(formatPlanLine(item({ sets: [5, 6], duration_s: [20, 30] })), "5–6 × 20–30 s");
  assert.equal(formatPlanLine(item({ sets: [3, 3], distance_m: [60, 60] })), "3 × 60 m");
  assert.equal(formatPlanLine(item({ sets: [1, 1], duration_s: [90, 90] })), "1 × 1:30");
  assert.equal(formatPlanLine(item({ reps: [10, 10], load_pct: 80 })), "10 @ 80 %"); // no 1RM known yet
  assert.equal(formatPlanLine(item({ sets: [2, 2] })), "2 Sätze");
});

test("setProgress: the next set of the plan, optional ones marked", () => {
  const p = item({ sets: [5, 6] });
  assert.equal(setProgress(p, 0), "Satz 1 von 6");
  assert.equal(setProgress(p, 5), "Satz 6 von 6 (optional)");
  assert.equal(setProgress(p, 6), "Geplante Sätze erledigt");
  assert.equal(setProgress(item({}), 0), "Satz 1 von 1");
});

test("cardLine: the plan before the first set, then done against planned", () => {
  const be = (over: Partial<SessionExercise>): SessionExercise => ({
    id: "be",
    position: 0,
    exercise: { id: "e", name: "Bankziehen", fields: ["weight", "reps"], archived: false, muscles: { primary: [], secondary: [] } },
    note: null,
    sets: [],
    last_time: null,
    planned: null,
    ...over,
  });
  const planned = { ...item({ sets: [4, 4], reps: [5, 5], weight_kg: 100 }), test: null };
  assert.equal(cardLine(be({ planned })), "4 × 5 @ 100 kg");
  assert.equal(cardLine(be({})), "Noch keine Sätze");
  const set = { id: "s", position: 1, weight_kg: 100, reps: 5, duration_s: null, distance_m: null, is_max: false, rpe: null, note: null, logged_at: "x" };
  assert.equal(cardLine(be({ planned, sets: [set, set] })), "2 × 5 @ 100 kg · 2 von 4");
});

test("currentWeek: the week of the next open session, else the last", () => {
  const w = (number: number, ...states: ("done" | "open")[]): PlanWeek => ({
    id: `w${number}`,
    number,
    phase_id: null,
    phase: null,
    deload: false,
    sessions: states.map((state, i) => ({ id: `s${number}${i}`, position: i, label: "A", state, skip_note: null, session_id: null, items: [] })),
  });
  assert.equal(currentWeek([w(1, "done"), w(2, "done", "open"), w(3, "open")])?.number, 2);
  assert.equal(currentWeek([w(1, "done"), w(2, "done")])?.number, 2);
  assert.equal(currentWeek([]), null);
});

test("groupWeeksByPhase: neighbouring weeks of one phase form a cluster", () => {
  const phases = [{ id: "a", name: "Aufbau", note: null }, { id: "p", name: "Peak", note: "kurz" }];
  const w = (number: number, phase_id: string | null): PlanWeek => ({ id: `w${number}`, number, phase_id, phase: null, deload: false, sessions: [] });
  const shape = (weeks: PlanWeek[]) => groupWeeksByPhase(weeks, phases).map((c) => [c.phase?.name ?? null, c.weeks.map((x) => x.number)]);
  assert.deepEqual(shape([w(1, "a"), w(2, "a"), w(3, "p")]), [["Aufbau", [1, 2]], ["Peak", [3]]]);
  assert.deepEqual(shape([w(1, "a"), w(2, "p"), w(3, "a")]), [["Aufbau", [1]], ["Peak", [2]], ["Aufbau", [3]]]);
  assert.deepEqual(shape([w(1, null), w(2, null), w(3, "p")]), [[null, [1, 2]], ["Peak", [3]]]);
  assert.deepEqual(shape([]), []);
});

test("clusterProgress: weeks and the sessions done or skipped", () => {
  const s = (state: "done" | "skipped" | "open") => ({ id: state, position: 0, label: "A", state, skip_note: null, session_id: null, items: [] });
  const w = (...states: ("done" | "skipped" | "open")[]): PlanWeek => ({ id: "w", number: 1, phase_id: null, phase: null, deload: false, sessions: states.map(s) });
  assert.equal(clusterProgress([w("done", "skipped"), w("open", "open")]), "2 Wochen · 2 von 4 Einheiten");
  assert.equal(clusterProgress([w()]), "1 Woche · 0 von 0 Einheiten");
});

test("weekDates: Monday to Sunday counted from the start date", () => {
  assert.equal(weekDates("2026-08-31", 1), "31.8.–6.9.");
  assert.equal(weekDates("2026-08-31", 8), "19.10.–25.10.");
});

test("findPlanned: the planned session and its week", () => {
  const session = { id: "s1", position: 0, label: "B", state: "open" as const, skip_note: null, session_id: null, items: [] };
  const weeks: PlanWeek[] = [{ id: "w", number: 8, phase_id: null, phase: null, deload: false, sessions: [session] }];
  assert.equal(findPlanned(weeks, "s1")?.week.number, 8);
  assert.equal(findPlanned(weeks, "nope"), null);
});

test("joinStartDate: week 1 starts on the coming Monday, week N makes week N the current one", () => {
  const wednesday = new Date(2026, 9, 28, 10, 0); // 2026-10-28
  assert.equal(joinStartDate(1, wednesday), "2026-11-02");
  assert.equal(joinStartDate(3, wednesday), "2026-10-12"); // Monday of this week minus 14 days
  assert.equal(joinStartDate(2, new Date(2026, 9, 25)), "2026-10-12"); // a Sunday belongs to the week of Monday the 19th
});

test("copyName: the original's name with a suffix, never longer than the server takes", () => {
  assert.equal(copyName("Bankziehen"), "Bankziehen (Kopie)");
  const long = copyName(`${"A".repeat(70)} ${"B".repeat(9)}`);
  assert.equal(long.length, PROGRAM_NAME_MAX);
  assert.ok(long.endsWith("B (Kopie)"));
  assert.equal(copyName(`${"A".repeat(71)} BBBBBBBB`), `${"A".repeat(71)} (Kopie)`); // no blank left before the suffix
});

test("copyStartDate: a fresh copy starts on the coming Monday, a fork keeps one's start or makes the entry week current", () => {
  const wednesday = new Date(2026, 9, 28);
  const mine = { joined: true, start_date: "2026-08-31" };
  const offered = { joined: false, start_date: null };
  assert.equal(copyStartDate(mine, null, wednesday), "2026-11-02");
  assert.equal(copyStartDate(mine, 3, wednesday), "2026-08-31");
  assert.equal(copyStartDate(offered, 3, wednesday), "2026-10-12");
  assert.equal(copyStartDate(offered, null, wednesday), "2026-11-02");
});

test("outlineOf: the planned sessions in training order with their week", () => {
  const week = (number: number, labels: string[]) => ({ id: `w${number}`, number, phase_id: null, phase: null, deload: false, sessions: labels.map((label) => ({ id: `${number}${label}`, position: 0, label, state: "open" as const, skip_note: null, session_id: null, items: [] })) });
  assert.deepEqual(outlineOf([week(1, ["A", "B"]), week(2, ["A"])]), [{ id: "1A", week: 1, label: "A" }, { id: "1B", week: 1, label: "B" }, { id: "2A", week: 2, label: "A" }]);
});
