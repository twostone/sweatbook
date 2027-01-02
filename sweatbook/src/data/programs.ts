import { isoNow, transaction, type Db } from "../db.ts";
import { ConflictError, ForbiddenError, InvalidError, nameKey, newId, nextPosition, NotFoundError, tidy, toBool } from "./common.ts";
import { insertBlock } from "./blocks.ts";
import { assertUsable, getExercise } from "./exercises.ts";
import { COPY_SKIP_NOTE, ITEM_COLUMNS, PlanContext, planItem, SESSION_OF_PLANNED, WITH_SETS, type ExerciseRef, type PlanItem, type PlanItemRow, type Range } from "./plan.ts";
import { getSession, insertSession, type SessionTree } from "./sessions.ts";
import { TEST_COLUMNS, type ExerciseTest, type TestKind } from "./tests.ts";

// A program is a multi-week plan: weeks (in a phase, with a deload flag) hold planned sessions ("A", "B"), which
// hold plan lines. Done is not stored: a planned session is done when a session with sets hangs on it, or skipped.
export type PlannedSessionState = "done" | "skipped" | "open";

export type PlannedSessionTree = {
  id: string;
  position: number;
  label: string;
  state: PlannedSessionState;
  skip_note: string | null;
  session_id: string | null; // the newest session started from it
  items: PlanItem[];
};
// A phase (mesocycle) groups neighbouring weeks; its weeks name it by id, `phase` on a week is its name.
export type PhaseTree = { id: string; name: string; note: string | null };
export type WeekTree = { id: string; number: number; phase_id: string | null; phase: string | null; deload: boolean; sessions: PlannedSessionTree[] };
export type NextWorkout = { planned_session_id: string; week: number; phase: string | null; label: string };

// A planned session in training order, without its contents: what a joiner picks the entry point from.
export type OutlineEntry = { id: string; week: number; label: string };

export type ProgramSummary = {
  id: string;
  name: string;
  start_date: string; // YYYY-MM-DD, the Monday of week 1 (the asking user's own)
  archived: boolean; // the asking user's own too
  shared: boolean; // visible to every user, who can join it
  owned: boolean; // the asking user created it: only they delete, rename and share it
  joined: boolean; // false = shared by somebody else, not taken up yet
  owner_name: string | null;
  done: number; // planned sessions done or skipped
  total: number;
  next: NextWorkout | null; // the first open planned session in order
  outline: OutlineEntry[] | null; // only for a program not joined yet
  // The program it was duplicated from, while the user may still read that. joined: they can open it (else it is only listed).
  copied_from: { id: string; name: string; joined: boolean } | null;
};
// missing_one_rms: reference exercises whose 1RM the user lacks, for percent lines still to train (those show no weight).
export type ProgramTree = ProgramSummary & {
  phases: PhaseTree[];
  weeks: WeekTree[];
  tests: (ExerciseTest & { exercise_name: string })[];
  missing_one_rms: ExerciseRef[];
};

// A percent line without a weight lacks the 1RM of its reference exercise; only planned sessions still open count,
// since nothing is left to do for the others. One entry per exercise, in plan order.
export function missingOneRms(weeks: WeekTree[]): ExerciseRef[] {
  const missing = new Map<string, ExerciseRef>();
  for (const session of weeks.flatMap((w) => w.sessions)) {
    if (session.state !== "open") continue;
    for (const item of session.items) if (item.load_pct !== null && item.weight_kg === null && item.load_ref) missing.set(item.load_ref.id, item.load_ref);
  }
  return [...missing.values()];
}

type ProgramRow = {
  id: string;
  name: string;
  start_date: string;
  archived: number;
  shared: number;
  user_id: string;
  owner_name: string | null;
  member: string | null; // set when the user has joined (the owner always has)
  source_id: string | null; // the program it was duplicated from; null too when the user may not read that one
  source_name: string | null;
  source_member: string | null;
};

// Who may work with a program: its owner, and the members of a shared one. Everything else is a 404 (never tell
// "unknown" and "not yours" apart). Takes the user id twice.
const ACCESS = `(p.user_id = ? OR (p.shared = 1 AND EXISTS (SELECT 1 FROM program_member m WHERE m.program_id = p.id AND m.user_id = ?)))`;
// Who may read a program, and so duplicate it: the owner and, while it is shared, everybody (joining needs no more).
const readable = (alias: string) => `(${alias}.user_id = ? OR ${alias}.shared = 1)`;

// start_date and archived are the user's own, from their membership; the program's own columns are not read any more.
// The source of a copy is only named while the user may read it (never the name of somebody's private program).
const PROGRAM_SELECT = `
  SELECT p.id, p.name, m.start_date, COALESCE(m.archived, 0) AS archived, p.shared, p.user_id, u.display_name AS owner_name, m.user_id AS member,
    src.id AS source_id, src.name AS source_name, sm.user_id AS source_member
  FROM program p JOIN app_user u ON u.id = p.user_id LEFT JOIN program_member m ON m.program_id = p.id AND m.user_id = ?
    LEFT JOIN program src ON src.id = p.copied_from_program_id AND ${readable("src")}
    LEFT JOIN program_member sm ON sm.program_id = src.id AND sm.user_id = ?`;
// PROGRAM_SELECT takes the user id three times (membership, readable source, membership of the source).
const who = (userId: string): [string, string, string] => [userId, userId, userId];

// Throws the 404 when the user may not work with the program.
export function programRow(db: Db, userId: string, id: string): ProgramRow {
  const row = db.prepare(`${PROGRAM_SELECT} WHERE p.id = ? AND ${ACCESS}`).get(...who(userId), id, userId, userId) as ProgramRow | undefined;
  if (!row) throw new NotFoundError("program");
  return row;
}

function ownedProgramRow(db: Db, userId: string, id: string): ProgramRow {
  const row = programRow(db, userId, id);
  if (row.user_id !== userId) throw new ForbiddenError("only the owner may do this");
  return row;
}

// The program a week / planned session / plan line belongs to; foreign or unknown ids are the same 404.
function ownerOf(db: Db, userId: string, what: "phase" | "week" | "planned session" | "plan line", id: string): string {
  const sql = {
    phase: "SELECT p.id FROM program_phase ph JOIN program p ON p.id = ph.program_id WHERE ph.id = ?",
    week: "SELECT p.id FROM program_week w JOIN program p ON p.id = w.program_id WHERE w.id = ?",
    "planned session": "SELECT p.id FROM planned_session ps JOIN program_week w ON w.id = ps.week_id JOIN program p ON p.id = w.program_id WHERE ps.id = ?",
    "plan line": `SELECT p.id FROM planned_item pi JOIN planned_session ps ON ps.id = pi.planned_session_id
       JOIN program_week w ON w.id = ps.week_id JOIN program p ON p.id = w.program_id WHERE pi.id = ?`,
  }[what];
  const row = db.prepare(`${sql} AND ${ACCESS}`).get(id, userId, userId) as { id: string } | undefined;
  if (!row) throw new NotFoundError(what);
  return row.id;
}

type SessionRow = {
  id: string;
  week_id: string;
  week: number;
  phase: string | null;
  position: number;
  label: string;
  skipped_at: string | null;
  skip_note: string | null;
  session_id: string | null;
  done_at: string | null;
  done_on: string | null; // the planned session the session behind done_at hangs on: this one or its origin
};

// All planned sessions of a program in training order, with what hangs on them: the user's own sessions and skips.
// A planned session of a copy also counts the sessions of its origin (training from before the copy).
// done_at: when the first session with sets started (the day whose 1RM counts for the weights).
function sessionRows(db: Db, userId: string, programId: string): SessionRow[] {
  return db
    .prepare(
      `SELECT ps.id, ps.week_id, w.number AS week, ph.name AS phase, ps.position, ps.label, k.skipped_at, k.skip_note,
         (SELECT s.id FROM session s WHERE ${SESSION_OF_PLANNED} AND s.user_id = ? ORDER BY s.started_at DESC LIMIT 1) AS session_id,
         (SELECT s.started_at FROM session s WHERE ${SESSION_OF_PLANNED} AND s.user_id = ? AND ${WITH_SETS} ORDER BY s.started_at LIMIT 1) AS done_at,
         (SELECT s.planned_session_id FROM session s WHERE ${SESSION_OF_PLANNED} AND s.user_id = ? AND ${WITH_SETS} ORDER BY s.started_at LIMIT 1) AS done_on
       FROM planned_session ps JOIN program_week w ON w.id = ps.week_id LEFT JOIN program_phase ph ON ph.id = w.phase_id
         LEFT JOIN planned_session_skip k ON k.planned_session_id = ps.id AND k.user_id = ?
       WHERE w.program_id = ? ORDER BY w.number, ps.position`,
    )
    .all(userId, userId, userId, userId, programId) as SessionRow[];
}

const stateOf = (row: SessionRow): PlannedSessionState => (row.done_at !== null ? "done" : row.skipped_at !== null ? "skipped" : "open");

function summarize(userId: string, program: ProgramRow, rows: SessionRow[]): ProgramSummary {
  const open = rows.filter((r) => stateOf(r) === "open");
  const first = open[0];
  return {
    id: program.id,
    name: program.name,
    start_date: program.start_date,
    archived: toBool(program.archived),
    shared: toBool(program.shared),
    owned: program.user_id === userId,
    joined: program.member !== null,
    owner_name: program.owner_name,
    done: rows.length - open.length,
    total: rows.length,
    next: first ? { planned_session_id: first.id, week: first.week, phase: first.phase, label: first.label } : null,
    outline: program.member === null ? outlineOf(rows) : null,
    copied_from:
      program.source_id !== null && program.source_name !== null ? { id: program.source_id, name: program.source_name, joined: program.source_member !== null } : null,
  };
}

const outlineOf = (rows: SessionRow[]): OutlineEntry[] => rows.map((r) => ({ id: r.id, week: r.week, label: r.label }));

// The planned sessions in training order of a program one may read (joined or only shared): what an entry point is
// picked from. An unknown program has none.
export function programOutline(db: Db, userId: string, id: string): OutlineEntry[] {
  const found = db.prepare(`SELECT p.id FROM program p WHERE p.id = ? AND ${readable("p")}`).get(id, userId);
  return found ? outlineOf(sessionRows(db, userId, id)) : [];
}

// Own and joined programs, active ones first (newest first), then archived ones; then the shared ones not joined yet.
export function listPrograms(db: Db, userId: string): ProgramSummary[] {
  const programs = db
    .prepare(`${PROGRAM_SELECT} WHERE p.user_id = ? OR p.shared = 1 ORDER BY (m.user_id IS NULL), COALESCE(m.archived, 0), p.created_at DESC, p.id`)
    .all(...who(userId), userId) as ProgramRow[];
  return programs.map((p) => summarize(userId, p, sessionRows(db, userId, p.id)));
}

// The whole program in one answer, with computed weights and the test values that matter to it.
export function getProgram(db: Db, userId: string, id: string): ProgramTree {
  const program = programRow(db, userId, id);
  const rows = sessionRows(db, userId, id);
  const ctx = new PlanContext(db, userId);
  const itemsOf = db.prepare(`SELECT ${ITEM_COLUMNS} FROM planned_item WHERE planned_session_id = ? ORDER BY position`);
  const weeks = (
    db
      .prepare(
        `SELECT w.id, w.number, w.phase_id, ph.name AS phase, w.deload FROM program_week w
         LEFT JOIN program_phase ph ON ph.id = w.phase_id WHERE w.program_id = ? ORDER BY w.number`,
      )
      .all(id) as { id: string; number: number; phase_id: string | null; phase: string | null; deload: number }[]
  ).map(
    (w): WeekTree => ({
      id: w.id,
      number: w.number,
      phase_id: w.phase_id,
      phase: w.phase,
      deload: toBool(w.deload),
      sessions: rows
        .filter((r) => r.week_id === w.id)
        .map((r) => ({
          id: r.id,
          position: r.position,
          label: r.label,
          state: stateOf(r),
          skip_note: r.skip_note,
          session_id: r.session_id,
          items: (itemsOf.all(r.id) as PlanItemRow[]).map((item) => planItem(ctx, item, r.done_at?.slice(0, 10) ?? null)),
        })),
    }),
  );
  const tests = db
    .prepare(
      `SELECT ${TEST_COLUMNS}, e.name AS exercise_name FROM exercise_test t JOIN exercise e ON e.id = t.exercise_id
       WHERE t.user_id = ? AND t.exercise_id IN (
         SELECT pi.exercise_id FROM planned_item pi JOIN planned_session ps ON ps.id = pi.planned_session_id
           JOIN program_week w ON w.id = ps.week_id WHERE w.program_id = ? AND pi.test_kind IS NOT NULL
         UNION
         SELECT pi.load_ref_exercise_id FROM planned_item pi JOIN planned_session ps ON ps.id = pi.planned_session_id
           JOIN program_week w ON w.id = ps.week_id WHERE w.program_id = ? AND pi.load_ref_exercise_id IS NOT NULL)
       ORDER BY t.tested_on, e.name`,
    )
    .all(userId, id, id) as (ExerciseTest & { exercise_name: string })[];
  const phases = db
    .prepare(
      `SELECT id, name, note FROM program_phase ph WHERE program_id = ?
       ORDER BY (SELECT MIN(number) FROM program_week w WHERE w.phase_id = ph.id), name`,
    )
    .all(id) as PhaseTree[];
  return { ...summarize(userId, program, rows), phases, weeks, tests, missing_one_rms: missingOneRms(weeks) };
}

export type ProgramInput = { name: string; start_date: string };
// name and shared belong to the program (owner only); start_date and archived to the user's own membership.
export type ProgramPatch = { name?: string; shared?: boolean; start_date?: string; archived?: boolean };

// Also used by the import. The program's own start_date column is still filled (NOT NULL) but not read.
export function insertProgram(db: Db, userId: string, input: ProgramInput): string {
  const id = newId();
  const now = isoNow();
  db.prepare("INSERT INTO program (id, user_id, name, start_date, archived, created_at) VALUES (?, ?, ?, ?, 0, ?)").run(id, userId, input.name, input.start_date, now);
  insertMember(db, id, userId, input.start_date);
  return id;
}

const insertMember = (db: Db, programId: string, userId: string, startDate: string): void => {
  db.prepare("INSERT INTO program_member (program_id, user_id, start_date, archived, joined_at) VALUES (?, ?, ?, 0, ?)").run(programId, userId, startDate, isoNow());
};

export function createProgram(db: Db, userId: string, input: ProgramInput): ProgramTree {
  const id = transaction(db, () => insertProgram(db, userId, input));
  return getProgram(db, userId, id);
}

export function updateProgram(db: Db, userId: string, id: string, patch: ProgramPatch): ProgramTree {
  const current = programRow(db, userId, id);
  if ((patch.name !== undefined || patch.shared !== undefined) && current.user_id !== userId) throw new ForbiddenError("only the owner may do this");
  transaction(db, () => {
    db.prepare("UPDATE program SET name = ?, shared = ? WHERE id = ?").run(patch.name ?? current.name, (patch.shared ?? toBool(current.shared)) ? 1 : 0, id);
    db.prepare("UPDATE program_member SET start_date = ?, archived = ? WHERE program_id = ? AND user_id = ?").run(
      patch.start_date ?? current.start_date,
      (patch.archived ?? toBool(current.archived)) ? 1 : 0,
      id,
      userId,
    );
  });
  return getProgram(db, userId, id);
}

export type DuplicateInput = ProgramInput & { archive_source?: boolean; start_planned_session_id?: string };

const insertSkip = (db: Db, plannedSessionId: string, userId: string, now: string, note: string): void => {
  db.prepare("INSERT INTO planned_session_skip (planned_session_id, user_id, skipped_at, skip_note) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(
    plannedSessionId,
    userId,
    now,
    note,
  );
};

// What the user has behind them when a copy starts at a later planned session (a snapshot of this moment): training
// stays where it is and is inherited through origin_id, the rest is skipped, with the note of the original if any.
function inheritProgress(db: Db, userId: string, earlier: SessionRow[], copyIds: Map<string, string>): void {
  const now = isoNow();
  for (const row of earlier) {
    const copyId = copyIds.get(row.id)!;
    if (row.done_on !== null) db.prepare("UPDATE planned_session SET origin_id = ? WHERE id = ?").run(row.done_on, copyId);
    else insertSkip(db, copyId, userId, now, row.skip_note ?? COPY_SKIP_NOTE);
  }
}

// A private copy of a program one may read, to change without touching the original: phases, weeks, planned sessions
// and lines. Deliberately not ACCESS: reading a shared program needs no membership, and somebody locked out of a
// program no longer shared gets the same 404 as everybody else.
// Without an entry point the copy starts open. With `start_planned_session_id` (a planned session of the source) it
// is a fork: what lies before counts as done or skipped for the user, from there on everything is open.
export function duplicateProgram(db: Db, userId: string, id: string, input: DuplicateInput): ProgramTree {
  const source = db.prepare(`${PROGRAM_SELECT} WHERE p.id = ? AND ${readable("p")}`).get(...who(userId), id, userId) as ProgramRow | undefined;
  if (!source) throw new NotFoundError("program");
  const rows = sessionRows(db, userId, id);
  const start = input.start_planned_session_id === undefined ? 0 : rows.findIndex((r) => r.id === input.start_planned_session_id);
  if (start < 0) throw new InvalidError("start_planned_session_id is not a planned session of this program");
  const copyId = transaction(db, () => {
    const copyIds = new Map<string, string>();
    const programId = insertProgram(db, userId, input);
    db.prepare("UPDATE program SET copied_from_program_id = ? WHERE id = ?").run(id, programId);
    const phaseIds = new Map<string, string>();
    for (const phase of db.prepare("SELECT id, name, note FROM program_phase WHERE program_id = ?").all(id) as PhaseTree[]) {
      phaseIds.set(phase.id, newId());
      db.prepare("INSERT INTO program_phase (id, program_id, name, note) VALUES (?, ?, ?, ?)").run(phaseIds.get(phase.id)!, programId, phase.name, phase.note);
    }
    const weeks = db.prepare("SELECT id, number, phase_id, deload FROM program_week WHERE program_id = ? ORDER BY number").all(id) as {
      id: string;
      number: number;
      phase_id: string | null;
      deload: number;
    }[];
    for (const week of weeks) {
      const weekId = newId();
      db.prepare("INSERT INTO program_week (id, program_id, number, phase_id, deload) VALUES (?, ?, ?, ?, ?)").run(
        weekId,
        programId,
        week.number,
        week.phase_id === null ? null : (phaseIds.get(week.phase_id) ?? null),
        week.deload,
      );
      for (const [from, to] of copySessions(db, week.id, weekId)) copyIds.set(from, to);
    }
    inheritProgress(db, userId, rows.slice(0, start), copyIds);
    // Archiving is the user's own; without a membership there is nothing to archive.
    if (input.archive_source) db.prepare("UPDATE program_member SET archived = 1 WHERE program_id = ? AND user_id = ?").run(id, userId);
    return programId;
  });
  return getProgram(db, userId, copyId);
}

export const JOIN_SKIP_NOTE = "vor dem Beitritt";

// Take up a program somebody shared, with a start date of one's own. With `startPlannedSessionId` every earlier
// planned session (training order) counts as skipped for the joiner. Joining again changes nothing.
export function joinProgram(db: Db, userId: string, id: string, startDate: string, startPlannedSessionId?: string): ProgramTree {
  const row = db.prepare(`${PROGRAM_SELECT} WHERE p.id = ? AND p.shared = 1`).get(...who(userId), id) as ProgramRow | undefined;
  if (!row) throw new NotFoundError("program");
  if (row.member !== null) return getProgram(db, userId, id);
  const rows = sessionRows(db, userId, id);
  const start = startPlannedSessionId === undefined ? 0 : rows.findIndex((r) => r.id === startPlannedSessionId);
  if (start < 0) throw new InvalidError("start_planned_session_id is not a planned session of this program");
  transaction(db, () => {
    insertMember(db, id, userId, startDate);
    const now = isoNow();
    for (const earlier of rows.slice(0, start)) insertSkip(db, earlier.id, userId, now, JOIN_SKIP_NOTE);
  });
  return getProgram(db, userId, id);
}

// Leaving keeps one's sessions; the owner cannot leave (they delete or stop sharing instead).
export function leaveProgram(db: Db, userId: string, id: string): void {
  const row = programRow(db, userId, id);
  if (row.user_id === userId) throw new ForbiddenError("the owner cannot leave");
  db.prepare("DELETE FROM program_member WHERE program_id = ? AND user_id = ?").run(id, userId);
}

// Before planned sessions go, in the same transaction: where copies inherited training from them (origin_id), the
// training moves over so that it survives. A user's sessions go to the oldest inheriting planned session in a program
// they are a member of; the other inheriting ones of that program's owner follow it there. The link from a set to its
// plan line is dropped, since the lines of a copy are its own. Sessions nobody inherits only lose their link, as ever.
function handOverSessions(db: Db, plannedSessionIds: string[]): void {
  const heirsOf = db.prepare(
    `SELECT ps.id, p.id AS program_id, p.user_id AS owner FROM planned_session ps JOIN program_week w ON w.id = ps.week_id
     JOIN program p ON p.id = w.program_id WHERE ps.origin_id = ? ORDER BY p.created_at, p.id`,
  );
  const usersOf = db.prepare("SELECT DISTINCT user_id FROM session WHERE planned_session_id = ?");
  const isMember = db.prepare("SELECT 1 FROM program_member WHERE program_id = ? AND user_id = ?");
  for (const id of plannedSessionIds) {
    const heirs = heirsOf.all(id) as { id: string; program_id: string; owner: string }[];
    if (heirs.length === 0) continue;
    const successorOf = new Map<string, string>();
    for (const { user_id } of usersOf.all(id) as { user_id: string }[]) {
      const heir = heirs.find((h) => isMember.get(h.program_id, user_id) !== undefined);
      if (!heir) continue;
      successorOf.set(user_id, heir.id);
      db.prepare(
        `UPDATE block_exercise SET planned_item_id = NULL WHERE block_id IN
           (SELECT b.id FROM block b JOIN session s ON s.id = b.session_id WHERE s.planned_session_id = ? AND s.user_id = ?)`,
      ).run(id, user_id);
      db.prepare("UPDATE session SET planned_session_id = ? WHERE planned_session_id = ? AND user_id = ?").run(heir.id, id, user_id);
    }
    for (const heir of heirs) {
      const successor = successorOf.get(heir.owner);
      if (successor !== undefined && successor !== heir.id) db.prepare("UPDATE planned_session SET origin_id = ? WHERE id = ?").run(successor, heir.id);
    }
  }
}

const plannedSessionsOf = (db: Db, column: "w.program_id" | "ps.week_id", id: string): string[] =>
  (db.prepare(`SELECT ps.id FROM planned_session ps JOIN program_week w ON w.id = ps.week_id WHERE ${column} = ?`).all(id) as { id: string }[]).map((r) => r.id);

// Sessions started from the program stay (everybody's); they lose the link, or move to a copy that inherited them.
export function deleteProgram(db: Db, userId: string, id: string): void {
  ownedProgramRow(db, userId, id);
  transaction(db, () => {
    handOverSessions(db, plannedSessionsOf(db, "w.program_id", id));
    db.prepare("DELETE FROM program WHERE id = ?").run(id);
  });
}

const nextWeekNumber = (db: Db, programId: string): number =>
  ((db.prepare("SELECT MAX(number) AS n FROM program_week WHERE program_id = ?").get(programId) as { n: number | null }).n ?? 0) + 1;

export function insertPlannedSession(db: Db, weekId: string, label: string): string {
  const id = newId();
  db.prepare("INSERT INTO planned_session (id, week_id, position, label) VALUES (?, ?, ?, ?)").run(
    id,
    weekId,
    nextPosition(db, "planned_session", "week_id", weekId),
    label,
  );
  return id;
}

// Phases

// The phase of the program with this name (compared like exercise names), created when there is none. null for no phase.
export function resolvePhase(db: Db, programId: string, name: string | null): string | null {
  const text = name === null ? "" : tidy(name);
  if (!text) return null;
  const phases = db.prepare("SELECT id, name FROM program_phase WHERE program_id = ?").all(programId) as { id: string; name: string }[];
  const found = phases.find((p) => nameKey(p.name) === nameKey(text));
  if (found) return found.id;
  const id = newId();
  db.prepare("INSERT INTO program_phase (id, program_id, name) VALUES (?, ?, ?)").run(id, programId, text);
  return id;
}

// A phase without weeks has nothing to show, so it goes with its last week.
export function pruneEmptyPhases(db: Db, programId: string): void {
  db.prepare("DELETE FROM program_phase WHERE program_id = ? AND NOT EXISTS (SELECT 1 FROM program_week w WHERE w.phase_id = program_phase.id)").run(programId);
}

// Renaming reaches every week of the phase. A name another phase of the program has is a conflict.
export function updatePhase(db: Db, userId: string, phaseId: string, patch: { name?: string; note?: string | null }): ProgramTree {
  const programId = ownerOf(db, userId, "phase", phaseId);
  transaction(db, () => {
    const current = db.prepare("SELECT name, note FROM program_phase WHERE id = ?").get(phaseId) as { name: string; note: string | null };
    const name = patch.name !== undefined ? tidy(patch.name) : current.name;
    if (!name) throw new InvalidError("name must not be empty");
    const others = db.prepare("SELECT id, name FROM program_phase WHERE program_id = ? AND id <> ?").all(programId, phaseId) as { id: string; name: string }[];
    const clash = others.find((p) => nameKey(p.name) === nameKey(name));
    if (clash) throw new ConflictError("name taken", { name, taken_by: clash.id });
    db.prepare("UPDATE program_phase SET name = ?, note = ? WHERE id = ?").run(name, patch.note !== undefined ? patch.note : current.note, phaseId);
  });
  return getProgram(db, userId, programId);
}

// The weeks stay, without a phase.
export function deletePhase(db: Db, userId: string, phaseId: string): ProgramTree {
  const programId = ownerOf(db, userId, "phase", phaseId);
  db.prepare("DELETE FROM program_phase WHERE id = ?").run(phaseId);
  return getProgram(db, userId, programId);
}

// Weeks

// The new week gets the next number. A copy takes phase, deload flag, planned sessions and lines of another week of the
// same program ("Woche kopieren": most weeks differ only in percent or sets).
export function addWeek(db: Db, userId: string, programId: string, opts: { phase?: string | null; deload?: boolean; copy_of?: string }): ProgramTree {
  programRow(db, userId, programId);
  transaction(db, () => {
    let source: { id: string; phase_id: string | null; deload: number } | undefined;
    if (opts.copy_of) {
      source = db.prepare("SELECT id, phase_id, deload FROM program_week WHERE id = ? AND program_id = ?").get(opts.copy_of, programId) as typeof source;
      if (!source) throw new NotFoundError("week");
    }
    const weekId = newId();
    db.prepare("INSERT INTO program_week (id, program_id, number, phase_id, deload) VALUES (?, ?, ?, ?, ?)").run(
      weekId,
      programId,
      nextWeekNumber(db, programId),
      opts.phase !== undefined ? resolvePhase(db, programId, opts.phase) : (source?.phase_id ?? null),
      (opts.deload ?? (source ? toBool(source.deload) : false)) ? 1 : 0,
    );
    if (source) copySessions(db, source.id, weekId);
  });
  return getProgram(db, userId, programId);
}

// Answers with the pairs [planned session, its copy], in order.
function copySessions(db: Db, fromWeekId: string, toWeekId: string): [string, string][] {
  const sessions = db.prepare("SELECT id, label FROM planned_session WHERE week_id = ? ORDER BY position").all(fromWeekId) as { id: string; label: string }[];
  const items = db.prepare(`SELECT ${ITEM_COLUMNS} FROM planned_item WHERE planned_session_id = ? ORDER BY position`);
  const pairs: [string, string][] = [];
  for (const session of sessions) {
    const copyId = insertPlannedSession(db, toWeekId, session.label);
    for (const item of items.all(session.id) as PlanItemRow[]) writeItem(db, copyId, null, rowToInput(item));
    pairs.push([session.id, copyId]);
  }
  return pairs;
}

export function updateWeek(db: Db, userId: string, weekId: string, patch: { phase?: string | null; deload?: boolean }): ProgramTree {
  const programId = ownerOf(db, userId, "week", weekId);
  transaction(db, () => {
    const current = db.prepare("SELECT phase_id, deload FROM program_week WHERE id = ?").get(weekId) as { phase_id: string | null; deload: number };
    db.prepare("UPDATE program_week SET phase_id = ?, deload = ? WHERE id = ?").run(
      patch.phase !== undefined ? resolvePhase(db, programId, patch.phase) : current.phase_id,
      (patch.deload ?? toBool(current.deload)) ? 1 : 0,
      weekId,
    );
    pruneEmptyPhases(db, programId);
  });
  return getProgram(db, userId, programId);
}

export function deleteWeek(db: Db, userId: string, weekId: string): ProgramTree {
  const programId = ownerOf(db, userId, "week", weekId);
  transaction(db, () => {
    handOverSessions(db, plannedSessionsOf(db, "ps.week_id", weekId));
    db.prepare("DELETE FROM program_week WHERE id = ?").run(weekId);
    pruneEmptyPhases(db, programId);
  });
  return getProgram(db, userId, programId);
}

// Planned sessions

export function addPlannedSession(db: Db, userId: string, weekId: string, label: string): ProgramTree {
  const programId = ownerOf(db, userId, "week", weekId);
  insertPlannedSession(db, weekId, label);
  return getProgram(db, userId, programId);
}

// skipped is the user's own: true skips it for them (skip_note says why, e.g. "vor der App"), false takes the skip back.
export function updatePlannedSession(
  db: Db,
  userId: string,
  id: string,
  patch: { label?: string; skipped?: boolean; skip_note?: string | null },
): ProgramTree {
  const programId = ownerOf(db, userId, "planned session", id);
  const current = db.prepare("SELECT label FROM planned_session WHERE id = ?").get(id) as { label: string };
  const skip = db.prepare("SELECT skipped_at, skip_note FROM planned_session_skip WHERE planned_session_id = ? AND user_id = ?").get(id, userId) as
    | { skipped_at: string; skip_note: string | null }
    | undefined;
  transaction(db, () => {
    db.prepare("UPDATE planned_session SET label = ? WHERE id = ?").run(patch.label ?? current.label, id);
    if (!(patch.skipped ?? skip !== undefined)) {
      db.prepare("DELETE FROM planned_session_skip WHERE planned_session_id = ? AND user_id = ?").run(id, userId);
    } else {
      db.prepare(
        `INSERT INTO planned_session_skip (planned_session_id, user_id, skipped_at, skip_note) VALUES (?, ?, ?, ?)
         ON CONFLICT (planned_session_id, user_id) DO UPDATE SET skip_note = excluded.skip_note`,
      ).run(id, userId, skip?.skipped_at ?? isoNow(), patch.skip_note !== undefined ? patch.skip_note : (skip?.skip_note ?? null));
    }
  });
  return getProgram(db, userId, programId);
}

export function deletePlannedSession(db: Db, userId: string, id: string): ProgramTree {
  const programId = ownerOf(db, userId, "planned session", id);
  transaction(db, () => {
    handOverSessions(db, [id]);
    db.prepare("DELETE FROM planned_session WHERE id = ?").run(id);
  });
  return getProgram(db, userId, programId);
}

// Plan lines

export type PlanItemInput = {
  exercise_id: string | null;
  label: string | null;
  sets: Range | null;
  reps: Range | null;
  distance_m: Range | null;
  duration_s: Range | null;
  to_max: boolean;
  load_kg: number | null;
  load_kg_female: number | null;
  load_pct: number | null;
  load_ref_exercise_id: string | null;
  test_kind: TestKind | null;
  rest: string | null;
  note: string | null;
};
export type PlanItemPatch = Partial<PlanItemInput>;

const pair = (min: number | null, max: number | null): Range | null => (min === null || max === null ? null : [min, max]);

function rowToInput(row: PlanItemRow): PlanItemInput {
  return {
    exercise_id: row.exercise_id,
    label: row.label,
    sets: pair(row.sets_min, row.sets_max),
    reps: pair(row.reps_min, row.reps_max),
    distance_m: pair(row.distance_min_m, row.distance_max_m),
    duration_s: pair(row.duration_min_s, row.duration_max_s),
    to_max: toBool(row.to_max),
    load_kg: row.load_kg,
    load_kg_female: row.load_kg_female,
    load_pct: row.load_pct,
    load_ref_exercise_id: row.load_ref_exercise_id,
    test_kind: row.test_kind,
    rest: row.rest,
    note: row.note,
  };
}

// A line with an exercise may only have targets in fields the exercise has; a line without one is a note.
export function checkItem(db: Db, userId: string, input: PlanItemInput): void {
  if (input.exercise_id === null) {
    const targets = [input.label, input.sets, input.reps, input.distance_m, input.duration_s, input.load_kg, input.load_kg_female, input.load_pct, input.load_ref_exercise_id, input.test_kind];
    if (!input.note?.trim()) throw new InvalidError("a line without exercise needs a note");
    if (input.to_max || targets.some((t) => t !== null)) throw new InvalidError("a line without exercise has no targets");
    return;
  }
  const { fields } = getExercise(db, userId, input.exercise_id);
  const needs: [unknown, string, boolean][] = [
    [input.reps, "reps", fields.includes("reps")],
    [input.distance_m, "distance_m", fields.includes("distance")],
    [input.duration_s, "duration_s", fields.includes("duration")],
    [input.load_kg ?? input.load_pct, "load", fields.includes("weight")],
  ];
  for (const [value, name, has] of needs) if (value !== null && !has) throw new InvalidError(`${name} not allowed for this exercise`);
  if (input.load_kg_female !== null && input.load_kg === null) throw new InvalidError("load_kg_female needs load_kg");
  if (input.load_kg !== null && input.load_pct !== null) throw new InvalidError("load_kg and load_pct exclude each other");
  if ((input.load_pct === null) !== (input.load_ref_exercise_id === null)) throw new InvalidError("load_pct and load_ref_exercise_id belong together");
  if (input.load_ref_exercise_id !== null && !getExercise(db, userId, input.load_ref_exercise_id).fields.includes("weight")) {
    throw new InvalidError("load_ref_exercise_id needs an exercise with weight");
  }
  if (input.test_kind === "one_rm" && !fields.includes("weight")) throw new InvalidError("a 1RM test needs an exercise with weight");
}

// itemId null = insert. Inside a transaction of the caller.
export function writeItem(db: Db, plannedSessionId: string, itemId: string | null, input: PlanItemInput): void {
  const [sMin, sMax] = input.sets ?? [null, null];
  const [rMin, rMax] = input.reps ?? [null, null];
  const [dMin, dMax] = input.distance_m ?? [null, null];
  const [tMin, tMax] = input.duration_s ?? [null, null];
  const values = [
    input.exercise_id,
    input.label,
    sMin,
    sMax,
    rMin,
    rMax,
    dMin,
    dMax,
    tMin,
    tMax,
    input.to_max ? 1 : 0,
    input.load_kg,
    input.load_kg_female,
    input.load_pct,
    input.load_ref_exercise_id,
    input.test_kind,
    input.rest,
    input.note,
  ];
  if (itemId === null) {
    db.prepare(
      `INSERT INTO planned_item (id, planned_session_id, position, exercise_id, label, sets_min, sets_max, reps_min, reps_max,
         distance_min_m, distance_max_m, duration_min_s, duration_max_s, to_max, load_kg, load_kg_female, load_pct,
         load_ref_exercise_id, test_kind, rest, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(newId(), plannedSessionId, nextPosition(db, "planned_item", "planned_session_id", plannedSessionId), ...values);
  } else {
    db.prepare(
      `UPDATE planned_item SET exercise_id = ?, label = ?, sets_min = ?, sets_max = ?, reps_min = ?, reps_max = ?,
         distance_min_m = ?, distance_max_m = ?, duration_min_s = ?, duration_max_s = ?, to_max = ?, load_kg = ?, load_kg_female = ?, load_pct = ?,
         load_ref_exercise_id = ?, test_kind = ?, rest = ?, note = ? WHERE id = ?`,
    ).run(...values, itemId);
  }
}

export function addPlanItem(db: Db, userId: string, plannedSessionId: string, input: PlanItemInput): ProgramTree {
  const programId = ownerOf(db, userId, "planned session", plannedSessionId);
  transaction(db, () => {
    checkItem(db, userId, input);
    if (input.exercise_id !== null) assertUsable(getExercise(db, userId, input.exercise_id));
    writeItem(db, plannedSessionId, null, input);
  });
  return getProgram(db, userId, programId);
}

// Fields left out stay; null clears. The result as a whole must fit the exercise.
export function updatePlanItem(db: Db, userId: string, itemId: string, patch: PlanItemPatch): ProgramTree {
  const programId = ownerOf(db, userId, "plan line", itemId);
  transaction(db, () => {
    const row = db.prepare(`SELECT ${ITEM_COLUMNS} FROM planned_item WHERE id = ?`).get(itemId) as PlanItemRow;
    const given = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    const merged = { ...rowToInput(row), ...given };
    checkItem(db, userId, merged);
    if (merged.exercise_id !== null && merged.exercise_id !== row.exercise_id) assertUsable(getExercise(db, userId, merged.exercise_id));
    writeItem(db, "", itemId, merged);
  });
  return getProgram(db, userId, programId);
}

export function deletePlanItem(db: Db, userId: string, itemId: string): ProgramTree {
  const programId = ownerOf(db, userId, "plan line", itemId);
  db.prepare("DELETE FROM planned_item WHERE id = ?").run(itemId);
  return getProgram(db, userId, programId);
}

// The new order of all lines of a planned session; anything but exactly those ids is refused.
export function setItemOrder(db: Db, userId: string, plannedSessionId: string, itemIds: string[]): ProgramTree {
  const programId = ownerOf(db, userId, "planned session", plannedSessionId);
  transaction(db, () => {
    const current = (db.prepare("SELECT id FROM planned_item WHERE planned_session_id = ?").all(plannedSessionId) as { id: string }[]).map((r) => r.id);
    const same = itemIds.length === current.length && new Set(itemIds).size === current.length && itemIds.every((id) => current.includes(id));
    if (!same) throw new InvalidError("item_ids must list every line of the planned session once");
    const update = db.prepare("UPDATE planned_item SET position = ? WHERE id = ?");
    itemIds.forEach((id, position) => update.run(position, id));
  });
  return getProgram(db, userId, programId);
}

// Training from the plan

// A session for the planned session: one block per plan line with an exercise, remembering where it came from. Given
// started_at and ended_at it is entered afterwards (it then leaves an open session running); otherwise it starts now
// and ends the open one. After that it is a normal session.
export function startPlannedSession(db: Db, userId: string, plannedSessionId: string, times: { started_at?: string; ended_at?: string }): SessionTree {
  ownerOf(db, userId, "planned session", plannedSessionId);
  const sessionId = transaction(db, () => {
    const head = db
      .prepare("SELECT ps.label, w.number FROM planned_session ps JOIN program_week w ON w.id = ps.week_id WHERE ps.id = ?")
      .get(plannedSessionId) as { label: string; number: number };
    const id = insertSession(db, userId, { ...times, title: `Woche ${head.number} · ${head.label}` }, plannedSessionId);
    const items = db
      .prepare("SELECT id, exercise_id FROM planned_item WHERE planned_session_id = ? AND exercise_id IS NOT NULL ORDER BY position")
      .all(plannedSessionId) as { id: string; exercise_id: string }[];
    for (const item of items) {
      assertUsable(getExercise(db, userId, item.exercise_id));
      insertBlock(db, id, item.exercise_id, item.id);
    }
    return id;
  });
  return getSession(db, userId, sessionId);
}
