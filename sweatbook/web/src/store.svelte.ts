import { goto } from "$app/navigation";
import { page } from "$app/state";
import { untrack } from "svelte";
import * as api from "./api";
import { ApiError } from "./api";
import { loadCopy, removeAllCopies, removeCopy, saveCopy } from "./copies";
import { goUp, navigate, pageWatch, paths } from "./router.svelte";
import { withExercise, withUsage } from "./logic/catalog";
import { createFreshness } from "./logic/freshness";
import type { PlanTarget } from "./logic/plan-edit";
import { createdSession, withSession } from "./logic/session-list";
import { createWriteOnce } from "./logic/write-once";
import type { Exercise, Me, PlannedAfterDelete, ProgramSummary, SessionSummary, SessionTree, SetInput, SetLog } from "./types";

// Where the "add exercise" sheet puts the exercise it is given.
// blockId null = new block; replace = the block exercise the pick takes the place of (only without sets)
export type AddTarget = { sessionId: string; blockId: string | null; openAfter: boolean; replace?: string };

export type SheetState =
  | { kind: "none" }
  | { kind: "add-exercise"; target: AddTarget; query: string }
  | { kind: "session"; sessionId: string }
  | { kind: "block-menu"; sessionId: string; blockId: string }
  | { kind: "log-session" }
  | { kind: "log-planned"; plannedId: string }
  | { kind: "plan-edit"; target: PlanTarget };

export const app = $state({
  ready: false,
  me: null as Me | null,
  session: null as SessionTree | null,
  // null = not loaded yet and no stored copy
  sessions: null as SessionSummary[] | null,
  programs: null as ProgramSummary[] | null, // the followed ones: joined and not archived
  catalog: null as Exercise[] | null,
  // A stored copy is on screen and refreshing it failed for lack of a connection.
  stale: false,
  error: "",
  // Actions and page loads the user is waiting for; the progress bar shows while there are any.
  running: 0,
  // A write that must not happen twice is under way: its buttons are off everywhere, also after leaving the page.
  writing: false,
  sheet: { kind: "none" } as SheetState,
  // Set by "Übung anlegen" before it returns to the sheet, which then searches for it and marks it.
  created: null as { id: string; name: string } | null,
});

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function whileRunning<T>(fn: () => Promise<T>): Promise<T> {
  app.running++;
  try {
    return await fn();
  } finally {
    app.running--;
  }
}

// Runs an action and shows its error instead of throwing. Returns success.
export async function guard(fn: () => Promise<void>): Promise<boolean> {
  try {
    app.error = "";
    await whileRunning(fn);
    return true;
  } catch (e) {
    app.error = message(e);
    return false;
  }
}
export const dismissError = () => void (app.error = "");

// User: the last known one stands in at once, so the stored copies show without waiting for the server.
export async function init() {
  const cached = loadCopy("me");
  if (cached) {
    app.me = cached;
    app.sessions = loadCopy("sessions");
    app.programs = loadCopy("programs");
    app.catalog = loadCopy("catalog");
    app.ready = true;
  }
  await guard(async () => {
    const shown = app.me;
    try {
      const me = await api.getMe();
      if (app.me !== shown) return; // changed on the profile page meanwhile
      if (cached?.id !== me.id) forgetUserData();
      setMe(me);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) app.me = null;
      if (!app.me) throw e; // else the pages say themselves that they show stored copies
    }
  });
  app.ready = true;
}

export function setMe(me: Me) {
  app.me = me;
  saveCopy("me", me);
}

// Everything stored or shown belongs to one user. The layout then builds the page anew, which loads the new user's data.
function forgetUserData() {
  removeAllCopies();
  sessionFresh.cancel();
  Object.assign(app, { session: null, sessions: null, programs: null, catalog: null, stale: false });
}

// Session on screen
const sessionFresh = createFreshness();
let sessionConfirmed = false; // the shown session came from the server, not from the stored copy

// Every session tree that is shown goes through here, from the server or from the stored copy.
function setSession(tree: SessionTree) {
  if (app.session?.id === tree.id) sessionFresh.changed();
  else sessionFresh.cancel();
  app.session = tree;
}

function setServerSession(tree: SessionTree) {
  setSession(tree);
  app.stale = false;
  sessionConfirmed = true;
  saveCopy("session", tree);
}

function cacheSession() {
  sessionFresh.changed();
  if (app.session) saveCopy("session", $state.snapshot(app.session));
}

// The stored copy shows at once and the server's answer replaces it. Nothing to do for the session already shown.
export async function openSession(id: string) {
  if (app.session?.id === id && sessionConfirmed) return;
  if (app.session?.id !== id) {
    const copy = loadCopy("session");
    sessionConfirmed = false;
    if (copy?.id === id) setSession(copy);
    else app.session = null;
  }
  await loadSession(id);
}

export const leaveSession = () => sessionFresh.cancel();

export async function loadSession(id: string) {
  try {
    const tree = await sessionFresh.load(() => api.getSession(id));
    if (tree) setServerSession(tree);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) forgetSession(id);
    throw e;
  }
}

// A session that no longer exists: neither its copy nor its entry on the start page may come back.
export function forgetSession(id: string) {
  if (loadCopy("session")?.id === id) removeCopy("session");
  if (app.session?.id === id) {
    app.session = null;
    sessionConfirmed = false;
  }
  if (app.sessions) setSessions(app.sessions.filter((s) => s.id !== id));
}

// Start page: the open session and the latest few (the history page loads its own pages), and the followed programs.
const START_SESSIONS = 6;
const sessionsFresh = createFreshness();
const programsFresh = createFreshness();

function setSessions(sessions: SessionSummary[]) {
  sessionsFresh.changed();
  app.sessions = sessions;
  saveCopy("sessions", sessions);
}

async function loadSessions() {
  const sessions = await sessionsFresh.load(() => api.listSessions(START_SESSIONS));
  if (sessions) setSessions(sessions);
}

async function loadPrograms() {
  const programs = await programsFresh.load(api.listPrograms);
  if (!programs) return;
  app.programs = programs.filter((p) => p.joined && !p.archived);
  saveCopy("programs", app.programs);
}

export async function loadStart() {
  await Promise.all([loadSessions(), loadPrograms()]);
}

// Catalog: one list for every search and form.
const catalogFresh = createFreshness();

function setCatalog(catalog: Exercise[]) {
  catalogFresh.changed();
  app.catalog = catalog;
  saveCopy("catalog", catalog);
}

export async function loadCatalog() {
  const catalog = await catalogFresh.load(api.listExercises);
  if (catalog) setCatalog(catalog);
}

export const rememberExercise = (saved: Exercise) => app.catalog && setCatalog(withExercise(app.catalog, saved));
export const forgetExercise = (id: string) => app.catalog && setCatalog(app.catalog.filter((e) => e.id !== id));

// What a started or changed session means for the lists that are not loaded again right away.
function rememberSession(tree: SessionTree) {
  if (app.sessions) setSessions(withSession(app.sessions, tree, START_SESSIONS));
  if (app.catalog) setCatalog(withUsage(app.catalog, tree));
}

// The answer to a change: shown only while its session still is.
function showChanged(tree: SessionTree) {
  if (app.session?.id === tree.id) setServerSession(tree);
  rememberSession(tree);
}

// Block changes answer with the whole session, which simply replaces what is shown.
export const changeSession = (fn: () => Promise<SessionTree>) => guard(async () => showChanged(await fn()));

// Writes that must not happen twice, see logic/write-once.ts. One at a time; a tap meanwhile does nothing.
export const writeOnce = createWriteOnce();

async function guardOnce(fn: () => Promise<void>): Promise<boolean> {
  if (app.writing) return false;
  app.writing = true;
  const ok = await guard(fn);
  app.writing = false;
  return ok;
}

// A session change that must not be repeated blindly. landed: whether a session fetched after a lost answer has it.
export const changeSessionOnce = (sessionId: string, write: () => Promise<SessionTree>, landed: (fresh: SessionTree) => boolean) =>
  guardOnce(async () => {
    const find = async () => {
      const fresh = await api.getSession(sessionId);
      showChanged(fresh);
      return landed(fresh) ? fresh : null;
    };
    showChanged(await writeOnce(`session ${sessionId}`, write, find));
  });

type NewSession = { startedAt?: string; title?: string | null; plannedId?: string };

function createSession({ startedAt, title, plannedId }: NewSession): Promise<SessionTree> {
  const times = startedAt ? { started_at: startedAt, ended_at: startedAt } : {};
  return plannedId ? api.startPlannedSession(plannedId, times) : api.createSession({ ...times, title });
}

// Looks for the session a lost createSession made among the latest ones up to its start.
async function findCreated({ startedAt, plannedId }: NewSession, known: ReadonlySet<string>): Promise<SessionTree | null> {
  const upToStart = startedAt && new Date(Date.parse(startedAt) + 1).toISOString();
  const candidate = createdSession(await api.listSessions(START_SESSIONS, upToStart), known, startedAt);
  if (!candidate) return null;
  const tree = await api.getSession(candidate.id);
  return tree.plan?.planned_session_id === plannedId ? tree : null;
}

const openCreated = (input: NewSession) =>
  guardOnce(async () => {
    const stillHere = pageWatch();
    const known = new Set(app.sessions?.map((s) => s.id));
    const tree = await writeOnce("start", () => createSession(input), () => findCreated(input, known));
    rememberSession(tree);
    if (!stillHere()) return;
    setServerSession(tree);
    closeSheetThen(() => navigate(paths.session(tree.id)));
  });

export const startSession = () => openCreated({});

// A past training entered afterwards: created already ended (at its start, the only time known), so it neither shows
// as running nor ends at "now" when "Fertig" is tapped, and an open session keeps running. It stays fully editable.
export const logPastSession = (startedAt: string, title: string) => openCreated({ startedAt, title: title.trim() || null });

// A session from a planned session: one block per plan line. Without times it starts now (and ends an open session);
// with startedAt it is entered afterwards, done at once, like "Nachtragen" on the start page.
export const startPlanned = (plannedId: string, startedAt?: string) => openCreated({ plannedId, startedAt });

// Ends the session now (only if it is still open) and goes to the start.
export async function finishSession(tree: SessionTree) {
  const stillHere = pageWatch();
  const end = () => api.updateSession(tree.id, { ended_at: new Date().toISOString() });
  const ended = tree.ended_at !== null || (await changeSessionOnce(tree.id, end, (fresh) => fresh.ended_at !== null));
  if (ended && stillHere()) goUp(paths.start());
}

// planned: what becomes of the planned session(s) done only by it, see api.deleteSession.
export const deleteSession = (id: string, planned?: PlannedAfterDelete) =>
  guardOnce(async () => {
    const gone = () =>
      api.getSession(id).then(
        () => null,
        (e: unknown) => {
          if (e instanceof ApiError && e.status === 404) return true;
          throw e;
        },
      );
    await writeOnce(`session ${id}`, () => api.deleteSession(id, planned).then(() => true), gone);
  });

function exerciseSets(blockExerciseId: string): SetLog[] | null {
  for (const block of app.session?.blocks ?? []) {
    for (const be of block.exercises) if (be.id === blockExerciseId) return be.sets;
  }
  return null;
}

// Puts `replacement` (one set, or none to delete) where the set `id` is in the shown session.
function replaceSet(blockExerciseId: string, id: string, replacement: SetLog[]) {
  const sets = exerciseSets(blockExerciseId);
  const index = sets?.findIndex((s) => s.id === id) ?? -1;
  if (sets && index >= 0) sets.splice(index, 1, ...replacement);
  cacheSession();
}

function blockExercise(blockExerciseId: string) {
  for (const block of app.session?.blocks ?? []) {
    for (const be of block.exercises) if (be.id === blockExerciseId) return be;
  }
  return null;
}

// A set on a test line of the plan makes (or moves, or removes) a test value on the server, which the set's own answer
// does not carry: fetch just that part of the session. The set is saved either way, so a failure here stays silent.
async function refreshTest(blockExerciseId: string) {
  const shown = blockExercise(blockExerciseId);
  if (!shown?.planned?.test_kind || !app.session) return;
  try {
    const fresh = (await api.getSession(app.session.id)).blocks.flatMap((b) => b.exercises).find((e) => e.id === blockExerciseId);
    if (fresh) shown.planned = fresh.planned;
  } catch {
    // keep the test shown so far
  }
}

// Sets answer with themselves only; they are put into the shown session instead of loading it again.
export const addSets = (blockExerciseId: string, sets: SetInput[]) =>
  guard(async () => {
    const created = await api.addSets(blockExerciseId, sets);
    exerciseSets(blockExerciseId)?.push(...created);
    await refreshTest(blockExerciseId);
    cacheSession();
  });

export const updateSet = (blockExerciseId: string, id: string, patch: SetInput) =>
  guard(async () => {
    const updated = await api.updateSet(id, patch);
    replaceSet(blockExerciseId, id, [updated]);
    await refreshTest(blockExerciseId);
  });

export const deleteSet = (blockExerciseId: string, id: string) =>
  guard(async () => {
    await api.deleteSet(id);
    replaceSet(blockExerciseId, id, []);
    await refreshTest(blockExerciseId);
  });


// Sheets: an open sheet owns one history entry (same URL, SvelteKit's shallow routing), so "back" (Android button or
// gesture) closes it instead of leaving the page. The sheet lives in that entry's page.state: coming back from
// "Übung anlegen" opens it again as it was.
const NO_SHEET: SheetState = { kind: "none" };
const sheetInEntry = () => page.state.sheet;

// back/forward changes page.state; app.sheet follows it. untrack: openSheet sets app.sheet ahead of the navigation,
// that must not count as a change of the entry.
$effect.root(() => {
  $effect(() => {
    const next = page.state.sheet ?? NO_SHEET;
    untrack(() => {
      if (JSON.stringify(next) !== JSON.stringify($state.snapshot(app.sheet))) app.sheet = next;
    });
  });
});

const currentHash = () => location.hash || paths.start();

export function openSheet(sheet: SheetState) {
  app.error = "";
  const replacing = app.sheet.kind !== "none";
  app.sheet = sheet;
  void goto(currentHash(), { shallow: true, replace: replacing, persistState: true, state: { sheet: $state.snapshot(sheet) } });
}

// Keeps the sheet's entry up to date (e.g. the search text), so returning to it restores it.
export function rememberSheet(sheet: SheetState) {
  void goto(currentHash(), { shallow: true, replace: true, persistState: true, state: { sheet: $state.snapshot(sheet) } });
}

// Closes the sheet, then moves on once its history entry is gone (a navigation right away would race the
// history.back() and be undone by it).
export function closeSheetThen(next: () => void) {
  if (!sheetInEntry()) {
    app.sheet = NO_SHEET;
    next();
    return;
  }
  window.addEventListener("popstate", () => next(), { once: true });
  closeSheet();
}

export function closeSheet() {
  if (app.sheet.kind === "none") return;
  app.sheet = NO_SHEET;
  if (sheetInEntry()) history.back();
}
