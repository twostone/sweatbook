import { isoNow, transaction, type Db } from "../db.ts";
import { InvalidError, nameKey, newId } from "./common.ts";
import { assertUsable, insertExercise, listExercises, type Exercise, type Field } from "./exercises.ts";
import type { Muscles } from "./muscles.ts";
import { SESSION_OF_PLANNED, type Range } from "./plan.ts";
import { checkItem, getProgram, insertPlannedSession, insertProgram, programRow, pruneEmptyPhases, resolvePhase, writeItem, type PlanItemInput, type ProgramTree } from "./programs.ts";
import { createTest, type TestKind } from "./tests.ts";

// A whole program from one JSON file (the shape is validated in app.ts; what depends on the catalog, here). Exercises are
// matched by name or alias, missing ones are created (with fields and muscles of the file; found ones stay as they are).
// Everything or nothing.
export type ImportLine =
  | { text: string }
  | {
      exercise: string; // key from `exercises`
      label?: string;
      sets?: Range;
      reps?: Range;
      distance_m?: Range;
      duration_s?: Range;
      max?: boolean;
      load?: { kg: number; kg_female?: number } | { percent: number; of: string };
      test?: TestKind;
      rest?: string;
      note?: string;
    };

type ImportSession = { label: string; items: ImportLine[] };
type ImportWeek = { number: number; phase?: string; deload?: boolean; sessions: ImportSession[] };

export type ImportFile = {
  program: { name: string; start_date: string; start_week?: number };
  exercises: { key: string; name: string; fields: Field[]; muscles?: Muscles }[];
  tests?: { exercise: string; tested_on: string; kind: TestKind; weight_kg?: number; reps?: number; distance_m?: number; duration_s?: number; note?: string }[];
  weeks: ImportWeek[];
};

export type ImportResult = { program: ProgramTree; new_exercises: string[] };

export const PRE_APP_NOTE = "vor der App";

// dryRun: everything is checked and built, then rolled back, so the caller can show what an import would do.
function allOrNothing<T>(db: Db, dryRun: boolean, fn: () => T): T {
  if (!dryRun) return transaction(db, fn);
  db.exec("BEGIN");
  try {
    return fn();
  } finally {
    db.exec("ROLLBACK");
  }
}

export const importProgram = (db: Db, userId: string, file: ImportFile, dryRun = false): ImportResult =>
  allOrNothing(db, dryRun, () => run(db, userId, file));

// Errors name the exercise, like the other parts of the file.
function insertFileExercise(db: Db, userId: string, e: ImportFile["exercises"][number]): string {
  try {
    return insertExercise(db, userId, { name: e.name, fields: e.fields, muscles: e.muscles });
  } catch (err) {
    throw err instanceof InvalidError ? new InvalidError(`exercises "${e.key}": ${err.message}`) : err;
  }
}

type ExerciseId = (key: string, where: string) => string;

// The exercises of the file, found in the catalog or created; exerciseId turns a key of the file into the exercise's id.
function resolveFileExercises(db: Db, userId: string, exercises: ImportFile["exercises"]): { exerciseId: ExerciseId; newExercises: string[] } {
  const catalog = new Map<string, Exercise>(); // name or alias -> exercise
  for (const e of listExercises(db, userId)) for (const n of [e.name, ...e.aliases]) catalog.set(nameKey(n), e);
  const ids = new Map<string, string>(); // key in the file -> exercise id
  const newExercises: string[] = [];
  for (const e of exercises) {
    if (ids.has(e.key)) throw new InvalidError(`exercises: key "${e.key}" twice`);
    const found = catalog.get(nameKey(e.name));
    if (found) assertUsable(found);
    else newExercises.push(e.name);
    ids.set(e.key, found?.id ?? insertFileExercise(db, userId, e));
  }
  const exerciseId = (key: string, where: string): string => {
    const id = ids.get(key);
    if (id === undefined) throw new InvalidError(`${where}: unknown exercise "${key}"`);
    return id;
  };
  return { exerciseId, newExercises };
}

// The weeks of the file in order; a number may appear once.
function sortedWeeks(weeks: ImportWeek[]): ImportWeek[] {
  const seen = new Set<number>();
  for (const { number } of weeks) {
    if (seen.has(number)) throw new InvalidError(`weeks: number ${number} twice`);
    seen.add(number);
  }
  return [...weeks].sort((a, b) => a.number - b.number);
}

function insertWeek(db: Db, programId: string, week: ImportWeek): string {
  const id = newId();
  db.prepare("INSERT INTO program_week (id, program_id, number, phase_id, deload) VALUES (?, ?, ?, ?, ?)").run(
    id,
    programId,
    week.number,
    resolvePhase(db, programId, week.phase ?? null),
    week.deload ? 1 : 0,
  );
  return id;
}

// The checked lines of a planned session of the file; a mistake names the place.
function checkedLines(db: Db, userId: string, week: number, session: ImportSession, exerciseId: ExerciseId): PlanItemInput[] {
  return session.items.map((line, i) => {
    const where = `week ${week} ${session.label}, line ${i + 1}`;
    try {
      const input = toInput(line, (key) => exerciseId(key, where));
      checkItem(db, userId, input);
      return input;
    } catch (e) {
      throw e instanceof InvalidError && !e.message.startsWith(where) ? new InvalidError(`${where}: ${e.message}`) : e;
    }
  });
}

const writeLines = (db: Db, plannedSessionId: string, lines: PlanItemInput[]): void => {
  for (const line of lines) writeItem(db, plannedSessionId, null, line);
};

function run(db: Db, userId: string, file: ImportFile): ImportResult {
  const { exerciseId, newExercises } = resolveFileExercises(db, userId, file.exercises);
  const programId = insertProgram(db, userId, { name: file.program.name, start_date: file.program.start_date });

  file.tests?.forEach((t, i) => {
    const where = `tests[${i}]`;
    try {
      createTest(db, userId, exerciseId(t.exercise, where), t);
    } catch (e) {
      throw e instanceof InvalidError && !e.message.startsWith(where) ? new InvalidError(`${where}: ${e.message}`) : e;
    }
  });

  const startWeek = file.program.start_week ?? 1;
  const skip = db.prepare("INSERT INTO planned_session_skip (planned_session_id, user_id, skipped_at, skip_note) VALUES (?, ?, ?, ?)");
  for (const week of sortedWeeks(file.weeks)) {
    const weekId = insertWeek(db, programId, week);
    for (const session of week.sessions) {
      const sessionId = insertPlannedSession(db, weekId, session.label);
      if (week.number < startWeek) skip.run(sessionId, userId, isoNow(), PRE_APP_NOTE);
      writeLines(db, sessionId, checkedLines(db, userId, week.number, session, exerciseId));
    }
  }
  return { program: getProgram(db, userId, programId), new_exercises: newExercises };
}

// Weeks into an existing program: every week of the file replaces the one with its number, or is added; all others stay.
export type WeeksFile = Pick<ImportFile, "exercises" | "weeks">;
export type SessionChange = {
  label: string;
  action: "created" | "replaced" | "removed" | "kept"; // kept = somebody has a training from it, so it stays as it is
  lines_before: number;
  lines_after: number;
};
export type WeekChange = { number: number; action: "created" | "replaced"; sessions: SessionChange[] };
export type ImportWeeksResult = { program: ProgramTree; weeks: WeekChange[]; new_exercises: string[] };

export const importWeeks = (db: Db, userId: string, programId: string, file: WeeksFile, dryRun = false): ImportWeeksResult =>
  allOrNothing(db, dryRun, () => {
    programRow(db, userId, programId); // may the user edit it?
    const { exerciseId, newExercises } = resolveFileExercises(db, userId, file.exercises);
    const weeks = sortedWeeks(file.weeks).map((week) => replaceWeek(db, userId, programId, week, exerciseId));
    pruneEmptyPhases(db, programId);
    return { program: getProgram(db, userId, programId), weeks, new_exercises: newExercises };
  });

function replaceWeek(db: Db, userId: string, programId: string, week: ImportWeek, exerciseId: ExerciseId): WeekChange {
  const labels = new Set<string>();
  for (const { label } of week.sessions) {
    if (labels.has(nameKey(label))) throw new InvalidError(`week ${week.number}: session "${label}" twice`);
    labels.add(nameKey(label));
  }
  const found = db.prepare("SELECT id FROM program_week WHERE program_id = ? AND number = ?").get(programId, week.number) as { id: string } | undefined;
  const weekId = found?.id ?? insertWeek(db, programId, week);
  if (found) {
    db.prepare("UPDATE program_week SET phase_id = ?, deload = ? WHERE id = ?").run(resolvePhase(db, programId, week.phase ?? null), week.deload ? 1 : 0, weekId);
  }
  return { number: week.number, action: found ? "replaced" : "created", sessions: replaceSessions(db, userId, weekId, week, exerciseId) };
}

type CurrentSession = { id: string; label: string; lines: number; trained: number };

// Planned sessions are matched by label and keep their id, so everybody's skips stay. One with a training of anybody
// hanging on it is left alone, even without sets yet: a running training would lose its targets.
function replaceSessions(db: Db, userId: string, weekId: string, week: ImportWeek, exerciseId: ExerciseId): SessionChange[] {
  const remaining = db
    .prepare(
      `SELECT ps.id, ps.label, (SELECT COUNT(*) FROM planned_item pi WHERE pi.planned_session_id = ps.id) AS lines,
         EXISTS (SELECT 1 FROM session s WHERE ${SESSION_OF_PLANNED}) AS trained
       FROM planned_session ps WHERE ps.week_id = ? ORDER BY ps.position`,
    )
    .all(weekId) as CurrentSession[];
  const setPosition = db.prepare("UPDATE planned_session SET position = ? WHERE id = ?");
  const kept = (s: CurrentSession): SessionChange => ({ label: s.label, action: "kept", lines_before: s.lines, lines_after: s.lines });

  const changes = week.sessions.map((session, position): SessionChange => {
    const lines = checkedLines(db, userId, week.number, session, exerciseId); // also for a kept one: a mistake is a mistake
    const index = remaining.findIndex((s) => nameKey(s.label) === nameKey(session.label));
    const current = index < 0 ? undefined : remaining.splice(index, 1)[0];
    const id = current?.id ?? insertPlannedSession(db, weekId, session.label);
    setPosition.run(position, id);
    if (current?.trained) return kept(current);
    if (current) {
      db.prepare("DELETE FROM planned_item WHERE planned_session_id = ?").run(id);
      db.prepare("UPDATE planned_session SET label = ? WHERE id = ?").run(session.label, id);
    }
    writeLines(db, id, lines);
    return { label: session.label, action: current ? "replaced" : "created", lines_before: current?.lines ?? 0, lines_after: lines.length };
  });

  // What the file does not have: gone, unless somebody trained it (then it follows the others). No training hangs on a
  // removed one, so there is nothing to hand over to copies.
  let position = week.sessions.length;
  for (const session of remaining) {
    if (session.trained) {
      setPosition.run(position++, session.id);
      changes.push(kept(session));
    } else {
      db.prepare("DELETE FROM planned_session WHERE id = ?").run(session.id);
      changes.push({ label: session.label, action: "removed", lines_before: session.lines, lines_after: 0 });
    }
  }
  return changes;
}

function toInput(line: ImportLine, exerciseId: (key: string) => string): PlanItemInput {
  const empty: PlanItemInput = {
    exercise_id: null,
    label: null,
    sets: null,
    reps: null,
    distance_m: null,
    duration_s: null,
    to_max: false,
    load_kg: null,
    load_kg_female: null,
    load_pct: null,
    load_ref_exercise_id: null,
    test_kind: null,
    rest: null,
    note: null,
  };
  if ("text" in line) return { ...empty, note: line.text };
  const load = line.load;
  return {
    ...empty,
    exercise_id: exerciseId(line.exercise),
    label: line.label ?? null,
    sets: line.sets ?? null,
    reps: line.reps ?? null,
    distance_m: line.distance_m ?? null,
    duration_s: line.duration_s ?? null,
    to_max: line.max ?? false,
    load_kg: load && "kg" in load ? load.kg : null,
    load_kg_female: load && "kg" in load ? (load.kg_female ?? null) : null,
    load_pct: load && "percent" in load ? load.percent : null,
    load_ref_exercise_id: load && "percent" in load ? exerciseId(load.of) : null,
    test_kind: line.test ?? null,
    rest: line.rest ?? null,
    note: line.note ?? null,
  };
}
