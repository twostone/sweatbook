import type { Db } from "../db.ts";
import { toBool } from "./common.ts";
import { fieldsOf, type Field } from "./exercises.ts";
import { userSex, type Sex } from "./users.ts";
import { latestOneRm, testOfSets, type ExerciseTest, type TestKind } from "./tests.ts";

// One line of a planned session: what to train, with targets. Everything planned is computed when shown, never
// stored per set: the weight of a %-line comes from the newest 1RM, the planned sets from the upper bounds.
export type Range = [number, number]; // [min, max]; a fixed number is [n, n]
export type ExerciseRef = { id: string; name: string; fields: Field[] };

export type PlanItem = {
  id: string;
  position: number;
  exercise: ExerciseRef | null; // null = a note line ("Aufwärmen", "Ruhe vor dem Test")
  label: string | null; // variant of the exercise: "mit 45 kg — AMRAP"
  sets: Range | null;
  reps: Range | null;
  distance_m: Range | null;
  duration_s: Range | null;
  to_max: boolean;
  load_kg: number | null; // fixed load (the default, men's)
  load_kg_female: number | null; // optional separate fixed load for women
  load_pct: number | null; // or percent of the 1RM of load_ref …
  load_ref: ExerciseRef | null;
  weight_kg: number | null; // … which gives this weight (rounded), when a 1RM is known; for a fixed load the one that fits the user's sex
  test_kind: TestKind | null;
  rest: string | null;
  note: string | null;
};

export type PlanItemRow = {
  id: string;
  position: number;
  exercise_id: string | null;
  label: string | null;
  sets_min: number | null;
  sets_max: number | null;
  reps_min: number | null;
  reps_max: number | null;
  distance_min_m: number | null;
  distance_max_m: number | null;
  duration_min_s: number | null;
  duration_max_s: number | null;
  to_max: number;
  load_kg: number | null;
  load_kg_female: number | null;
  load_pct: number | null;
  load_ref_exercise_id: string | null;
  test_kind: TestKind | null;
  rest: string | null;
  note: string | null;
};

export const ITEM_COLUMNS =
  "id, position, exercise_id, label, sets_min, sets_max, reps_min, reps_max, distance_min_m, distance_max_m, duration_min_s, duration_max_s, to_max, load_kg, load_kg_female, load_pct, load_ref_exercise_id, test_kind, rest, note";

// Weights are plates: rounded to the nearest 2.5 kg.
const PLATE_STEP_KG = 2.5;
export const roundToPlate = (kg: number): number => Math.round(kg / PLATE_STEP_KG) * PLATE_STEP_KG;

const range = (min: number | null, max: number | null): Range | null => (min === null || max === null ? null : [min, max]);

// Exercises and 1RMs are looked up once per request.
export class PlanContext {
  private exercises = new Map<string, ExerciseRef>();
  private oneRms = new Map<string, number | null>();
  private sexLoaded = false;
  private sexValue: Sex | null = null;
  constructor(
    readonly db: Db,
    readonly userId: string,
  ) {}

  // The user's choice of which fixed weights plans show; read once.
  get sex(): Sex | null {
    if (!this.sexLoaded) {
      this.sexValue = userSex(this.db, this.userId);
      this.sexLoaded = true;
    }
    return this.sexValue;
  }

  exercise(id: string | null): ExerciseRef | null {
    if (id === null) return null;
    let ref = this.exercises.get(id);
    if (!ref) {
      const row = this.db.prepare("SELECT id, name, has_weight, has_reps, has_distance, has_duration FROM exercise WHERE id = ?").get(id) as
        | (Record<string, unknown> & { id: string; name: string })
        | undefined;
      if (!row) return null;
      ref = { id: row.id, name: row.name, fields: fieldsOf(row) };
      this.exercises.set(id, ref);
    }
    return ref;
  }

  oneRm(exerciseId: string, day: string | null): number | null {
    const key = `${exerciseId}|${day}`;
    if (!this.oneRms.has(key)) this.oneRms.set(key, latestOneRm(this.db, this.userId, exerciseId, day));
    return this.oneRms.get(key) ?? null;
  }
}

// The fixed load for this user: the women's weight if the user chose it and the line has one, else the default.
const fixedLoad = (ctx: PlanContext, row: PlanItemRow): number | null =>
  ctx.sex === "female" && row.load_kg_female !== null ? row.load_kg_female : row.load_kg;

// `day` (YYYY-MM-DD) is the training day for a done session; null = the newest 1RM known (for sessions still to come).
export function planItem(ctx: PlanContext, row: PlanItemRow, day: string | null): PlanItem {
  const oneRm = row.load_pct !== null && row.load_ref_exercise_id !== null ? ctx.oneRm(row.load_ref_exercise_id, day) : null;
  return {
    id: row.id,
    position: row.position,
    exercise: ctx.exercise(row.exercise_id),
    label: row.label,
    sets: range(row.sets_min, row.sets_max),
    reps: range(row.reps_min, row.reps_max),
    distance_m: range(row.distance_min_m, row.distance_max_m),
    duration_s: range(row.duration_min_s, row.duration_max_s),
    to_max: toBool(row.to_max),
    load_kg: row.load_kg,
    load_kg_female: row.load_kg_female,
    load_pct: row.load_pct,
    load_ref: ctx.exercise(row.load_ref_exercise_id),
    weight_kg: fixedLoad(ctx, row) ?? (oneRm !== null ? roundToPlate((oneRm * row.load_pct!) / 100) : null),
    test_kind: row.test_kind,
    rest: row.rest,
    note: row.note,
  };
}

export type SessionPlanned = PlanItem & { test: ExerciseTest | null }; // test: the value this session's sets produced

// The plan line behind an exercise of a session (null for one added freely). When the exercise was replaced in the
// session, the targets stay but the load and the test belong to the planned exercise, so they are dropped.
export function plannedOfBlockExercise(ctx: PlanContext, plannedItemId: string | null, blockExerciseId: string, exerciseId: string, day: string): SessionPlanned | null {
  if (plannedItemId === null) return null;
  const row = ctx.db.prepare(`SELECT ${ITEM_COLUMNS} FROM planned_item WHERE id = ?`).get(plannedItemId) as PlanItemRow | undefined;
  if (!row) return null;
  const item = planItem(ctx, row, day);
  const replaced = row.exercise_id !== exerciseId;
  const load = replaced ? { load_kg: null, load_kg_female: null, load_pct: null, load_ref: null, weight_kg: null, test_kind: null } : {};
  return { ...item, ...load, test: testOfSets(ctx.db, blockExerciseId) };
}

// A session counts for its planned session once it has sets. Expects the session as `s`.
export const WITH_SETS = `EXISTS (SELECT 1 FROM block b JOIN block_exercise be ON be.block_id = b.id JOIN set_log l ON l.block_exercise_id = be.id WHERE b.session_id = s.id)`;
// The sessions that make the planned session `ps` done: the ones started from it, and the ones of the planned session
// it was copied from (origin_id, only set for training before the copy). IN ignores a NULL origin.
export const SESSION_OF_PLANNED = "s.planned_session_id IN (ps.id, ps.origin_id)";

export type PlannedAfterDelete = "open" | "skipped";
export const COPY_SKIP_NOTE = "vor der Kopie";
export const DELETED_SKIP_NOTE = "Training gelöscht";

// The planned sessions that are done only because of this session, in programs the user is a member of: its own and
// the ones copies inherited from it. Deleting the session would open them all again.
function plannedDoneOnlyBy(db: Db, userId: string, sessionId: string): { own: string | null; inherited: string[] } {
  const rows = db
    .prepare(
      `SELECT ps.id, (ps.id = d.planned_session_id) AS own
       FROM session d JOIN planned_session ps ON d.planned_session_id IN (ps.id, ps.origin_id)
         JOIN program_week w ON w.id = ps.week_id
       WHERE d.id = ? AND d.user_id = ?
         AND EXISTS (SELECT 1 FROM session s WHERE s.id = d.id AND ${WITH_SETS})
         AND EXISTS (SELECT 1 FROM program_member m WHERE m.program_id = w.program_id AND m.user_id = d.user_id)
         AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id <> d.id AND s.user_id = d.user_id AND ${SESSION_OF_PLANNED} AND ${WITH_SETS})`,
    )
    .all(sessionId, userId) as { id: string; own: number }[];
  return { own: rows.find((r) => r.own === 1)?.id ?? null, inherited: rows.filter((r) => r.own !== 1).map((r) => r.id) };
}

// What deleting the session does to the plan, for the question the client asks: null when no planned session depends
// on it. Without a choice a planned session opens again as it always did; once copies depend on the session they
// would propose training from before the copy as the next workout, so then the default is to skip.
export type PlanDeletion = { default: PlannedAfterDelete; copies: number };
export function planDeletion(db: Db, userId: string, sessionId: string): PlanDeletion | null {
  const { own, inherited } = plannedDoneOnlyBy(db, userId, sessionId);
  if (own === null && inherited.length === 0) return null;
  return { default: inherited.length > 0 ? "skipped" : "open", copies: inherited.length };
}

// Called in the transaction that deletes the session, before it goes. One choice for every planned session concerned.
export function settlePlannedBeforeDelete(db: Db, userId: string, sessionId: string, choice: PlannedAfterDelete | undefined, now: string): void {
  const { own, inherited } = plannedDoneOnlyBy(db, userId, sessionId);
  const decided = choice ?? (inherited.length > 0 ? "skipped" : "open");
  if (decided === "open") return;
  const skip = db.prepare("INSERT INTO planned_session_skip (planned_session_id, user_id, skipped_at, skip_note) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING");
  if (own !== null) skip.run(own, userId, now, DELETED_SKIP_NOTE);
  for (const id of inherited) skip.run(id, userId, now, COPY_SKIP_NOTE);
}

// Where a session comes from: shown as its heading, with the note lines of the planned session on top.
// deletion: what deleting the session would do to the plan (filled by the session tree, null = nothing).
export type SessionPlan = {
  planned_session_id: string;
  program_id: string;
  program_name: string;
  week: number;
  phase: string | null;
  label: string;
  notes: string[];
  deletion: PlanDeletion | null;
};

export function planOfSession(db: Db, userId: string, sessionId: string, plannedSessionId: string | null): SessionPlan | null {
  if (plannedSessionId === null) return null;
  const row = db
    .prepare(
      `SELECT ps.id, ps.label, w.number AS week, ph.name AS phase, p.id AS program_id, p.name AS program_name
       FROM planned_session ps JOIN program_week w ON w.id = ps.week_id JOIN program p ON p.id = w.program_id
       LEFT JOIN program_phase ph ON ph.id = w.phase_id WHERE ps.id = ?`,
    )
    .get(plannedSessionId) as { id: string; label: string; week: number; phase: string | null; program_id: string; program_name: string } | undefined;
  if (!row) return null;
  const notes = db
    .prepare("SELECT note FROM planned_item WHERE planned_session_id = ? AND exercise_id IS NULL AND note IS NOT NULL ORDER BY position")
    .all(plannedSessionId) as { note: string }[];
  return {
    planned_session_id: row.id,
    program_id: row.program_id,
    program_name: row.program_name,
    week: row.week,
    phase: row.phase,
    label: row.label,
    notes: notes.map((n) => n.note),
    deletion: planDeletion(db, userId, sessionId),
  };
}
