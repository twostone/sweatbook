import type { SessionBlock, SessionSummary, SessionTree } from "../types.ts";

function summaryOf({ id, title, started_at, ended_at, note, blocks }: SessionTree): SessionSummary {
  const set_count = blocks.flatMap((b) => b.exercises).reduce((n, e) => n + e.sets.length, 0);
  return { id, title, started_at, ended_at, note, block_count: blocks.length, set_count };
}

// The latest sessions after one was started or changed, so the start page is right before it is loaded again. Only one
// session is open at a time (server rule); when the others really ended comes with the next load.
export function withSession(list: SessionSummary[], tree: SessionTree, limit: number): SessionSummary[] {
  const others = list.filter((s) => s.id !== tree.id).map((s) => (tree.ended_at === null && s.ended_at === null ? { ...s, ended_at: s.started_at } : s));
  return [summaryOf(tree), ...others].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, limit);
}

// The session a lost "create" made: empty and not known before. Entered afterwards = with this start, else the open one.
export function createdSession(list: SessionSummary[], known: ReadonlySet<string>, startedAt?: string): SessionSummary | null {
  const expected = (s: SessionSummary) => (startedAt === undefined ? s.ended_at === null : Date.parse(s.started_at) === Date.parse(startedAt));
  return list.find((s) => !known.has(s.id) && s.set_count === 0 && expected(s)) ?? null;
}

// The block that has a new entry of the exercise, compared with the session before.
export function addedBlock(before: SessionTree, after: SessionTree, exerciseId: string): SessionBlock | null {
  const known = new Set(before.blocks.flatMap((b) => b.exercises.map((e) => e.id)));
  return after.blocks.find((b) => b.exercises.some((e) => e.exercise.id === exerciseId && !known.has(e.id))) ?? null;
}
