import { goto } from "$app/navigation";
import { page } from "$app/state";
import { untrack } from "svelte";
import * as api from "./api";
import { ApiError } from "./api";
import { loadCopy, removeAllCopies, removeCopy, saveCopy } from "./copies";
import * as outbox from "./outbox.svelte";
import * as queued from "./logic/outbox";
import { goUp, navigate, pageWatch, paths } from "./router.svelte";
import { withExercise, withUsage } from "./logic/catalog";
import { createFreshness } from "./logic/freshness";
import type { PlanTarget } from "./logic/plan-edit";
import { createdSession, withSession } from "./logic/session-list";
import { createWriteOnce } from "./logic/write-once";
import type { Exercise, Me, PlannedAfterDelete, ProgramSummary, SessionBlock, SessionExercise, SessionSummary, SessionTree, SetInput, SetLog } from "./types";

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
    outbox.open(cached.id);
  }
  await guard(async () => {
    const shown = app.me;
    try {
      const me = await api.getMe();
      if (app.me !== shown) return; // changed on the profile page meanwhile
      useUser(me);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) app.me = null;
      if (!app.me) throw e; // else the pages say themselves that they show stored copies
    }
  });
  app.ready = true;
}

// The user the server names; another one than shown starts over with their own data and queue.
function useUser(me: Me) {
  if (app.me?.id !== me.id) forgetUserData();
  setMe(me);
  outbox.open(me.id);
}

export function setMe(me: Me) {
  app.me = me;
  saveCopy("me", me);
}

// Everything stored or shown belongs to one user. The layout then builds the page anew, which loads the new user's data.
function forgetUserData() {
  removeAllCopies();
  sessionFresh.cancel();
  serverSession = null;
  Object.assign(app, { session: null, sessions: null, programs: null, catalog: null, stale: false });
}

// Session on screen
const sessionFresh = createFreshness();
let sessionConfirmed = false; // the shown session came from the server, not from the stored copy

// What the server last said about the session. app.session is always this plus what the outbox still holds.
let serverSession: SessionTree | null = null;
// What the outbox got through since the page loaded, see receive.
const sent: queued.Operation[] = [];

// Every session tree that is shown goes through here, from the server (setSession) or from the stored copy.
function showSession(tree: SessionTree) {
  serverSession = tree;
  app.session = queued.applyOperations(tree, outbox.state.operations);
}

const showOutbox = () => {
  if (serverSession && serverSession.id === app.session?.id) showSession(serverSession);
};

function setSession(tree: SessionTree) {
  if (app.session?.id === tree.id) sessionFresh.changed();
  else sessionFresh.cancel();
  showSession(tree);
  app.stale = false;
  sessionConfirmed = true;
  saveCopy("session", tree);
}

// Asks for a session. The outbox may get a set through while the answer is on its way; whether the answer knows that
// set is unknown, so everything sent meanwhile is applied to it (twice does no harm).
async function receive(ask: () => Promise<SessionTree>): Promise<SessionTree> {
  const before = sent.length;
  return queued.applyOperations(await ask(), sent.slice(before));
}

// The stored copy shows at once and the server's answer replaces it. Nothing to do for the session already shown.
export async function openSession(id: string) {
  if (app.session?.id === id && sessionConfirmed) return;
  if (app.session?.id !== id) {
    const copy = loadCopy("session");
    sessionConfirmed = false;
    if (copy?.id === id) showSession(copy);
    else app.session = null;
  }
  await loadSession(id);
}

export const leaveSession = () => sessionFresh.cancel();

export async function loadSession(id: string) {
  try {
    const tree = await sessionFresh.load(() => receive(() => api.getSession(id)));
    if (tree) setSession(tree);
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
  if (app.session?.id === tree.id) setSession(tree);
  rememberSession(tree);
}

// Block changes answer with the whole session, which simply replaces what is shown.
export const changeSession = (fn: () => Promise<SessionTree>) => guard(async () => showChanged(await receive(fn)));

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
      const fresh = await receive(() => api.getSession(sessionId));
      showChanged(fresh);
      return landed(fresh) ? fresh : null;
    };
    showChanged(await receive(() => writeOnce(`session ${sessionId}`, write, find)));
  });

// Taking exercises out of the session (or deleting it) takes their unsent sets along.
export async function deleteBlock(sessionId: string, block: SessionBlock): Promise<boolean> {
  const gone = (fresh: SessionTree) => !fresh.blocks.some((b) => b.id === block.id);
  const ok = await changeSessionOnce(sessionId, () => api.deleteBlock(block.id), gone);
  if (ok) outbox.dropExercises(block.exercises.map((be) => be.id));
  return ok;
}

export async function removeBlockExercise(sessionId: string, blockExerciseId: string): Promise<boolean> {
  const gone = (fresh: SessionTree) => !fresh.blocks.some((b) => b.exercises.some((e) => e.id === blockExerciseId));
  const ok = await changeSessionOnce(sessionId, () => api.removeBlockExercise(blockExerciseId), gone);
  if (ok) outbox.dropExercises([blockExerciseId]);
  return ok;
}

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
    setSession(tree);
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
    outbox.dropSession(id);
  });

// Sets never wait for the server: they go through the outbox and show at once.
export const addSets = (be: SessionExercise, sets: SetInput[]) => outbox.add(queued.addSets(app.session!.id, be, sets));
export const addRound = (blockId: string, sets: { exercise: SessionExercise; set: SetInput }[]) =>
  outbox.add(queued.addRound(app.session!.id, blockId, sets));
export const updateSet = (be: SessionExercise, id: string, set: SetInput) => outbox.add(queued.updateSet(app.session!.id, be, id, set));
export const deleteSet = (be: SessionExercise, set: SetLog) => outbox.add(queued.deleteSet(app.session!.id, be, set));

// The exercise as it is now; a component's own copy only follows with the next update of the page.
export const shownExercise = (blockExerciseId: string): SessionExercise | undefined =>
  app.session?.blocks.flatMap((block) => block.exercises).find((be) => be.id === blockExerciseId);

function onSent(operation: queued.Operation) {
  sent.push(operation);
  if (serverSession?.id !== operation.sessionId) return;
  serverSession = queued.applyOperations(serverSession, [operation]);
  saveCopy("session", serverSession);
  showOutbox();
  if (needsReload(operation)) void reloadQuietly(operation.sessionId);
}

// A set on a test line of the plan makes (or moves, or removes) a test value on the server, which the set's own answer
// does not carry. Only after the last unsent change: earlier answers would be out of date. The stored copy shown
// offline is replaced as soon as the outbox shows that the server is back.
function needsReload(operation: queued.Operation): boolean {
  const { operations } = outbox.state;
  if (app.stale && operations.length === 0) return true;
  return queued.exercisesOf(operation).some((id) => shownExercise(id)?.planned?.test_kind && !queued.touches(operations, id));
}

// The set is saved either way, so a failure here stays silent.
async function reloadQuietly(sessionId: string) {
  try {
    const tree = await receive(() => api.getSession(sessionId));
    if (app.session?.id === sessionId) setSession(tree);
  } catch {
    // keep what is shown
  }
}

outbox.listen({ onChange: showOutbox, onSent, onOtherUser: useUser });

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
