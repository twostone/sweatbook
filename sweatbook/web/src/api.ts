import type { ItemBody } from "./logic/plan-edit";
import type {
  PlannedAfterDelete,
  Exercise,
  ExerciseInput,
  ExercisePatch,
  HistoryEntry,
  ExerciseTest,
  ImportResult,
  ApiToken,
  CreatedToken,
  McpInfo,
  Me,
  Sex,
  TokenScope,
  ProgramSummary,
  ProgramTree,
  SessionPatch,
  SessionSummary,
  SessionTree,
  NewSet,
  SetInput,
  SetLog,
  TestInput,
} from "./types";

// All URLs are relative to the document (never "/api/..."): the app runs under a changing HA ingress prefix.

// Server error codes (src/app.ts, src/data/*) in the words the user sees.
const MESSAGES: Record<string, string> = {
  "name taken": "Den Namen gibt es schon im Katalog.",
  "exercise archived": "Die Übung ist archiviert.",
  "exercise in use": "Die Übung wird schon benutzt und lässt sich nur archivieren.",
  "exercise has sets": "Die Übung hat schon Sätze und lässt sich nicht mehr ersetzen.",
  "set id taken": "Den Satz gibt es schon bei einer anderen Übung.",
  "only the owner may do this": "Das darf nur der Besitzer des Plans.",
  "the owner cannot leave": "Der Besitzer kann seinen Plan nicht verlassen.",
  "ended_at before started_at": "Das Ende liegt vor dem Start.",
};

const OFFLINE_MESSAGE = "Keine Verbindung. Die Eingaben bleiben auf dem Handy gespeichert.";
const READ_OFFLINE_MESSAGE = "Keine Verbindung zum Server.";
const READ_TIMEOUT_MESSAGE = "Der Server antwortet gerade nicht.";
const WRITE_TIMEOUT_MESSAGE = "Der Server hat nicht rechtzeitig geantwortet. Vielleicht ist es trotzdem gespeichert: bitte erst nachsehen, dann wiederholen.";

// How long a request may take. Reads give up early, a stored copy or "Erneut versuchen" is the better answer then. Writes wait
// longer: after giving up it is unknown whether the server still finishes them. An import writes a whole program.
const READ_TIMEOUT_MS = 10_000;
const WRITE_TIMEOUT_MS = 20_000;
const IMPORT_TIMEOUT_MS = 60_000;
// Changes to sets go out in the background (outbox.svelte.ts) and nobody waits: longer than the server's worst stalls, so
// only a dead connection is given up.
const SET_TIMEOUT_MS = 60_000;

// A gateway answering for an unreachable app (HA ingress, the Vite proxy) counts as no connection, like a dead spot.
const GATEWAY_ERRORS = [502, 503, 504];

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number, // 0 = no answer (network)
    readonly detail: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get offline() {
    return this.status === 0 || GATEWAY_ERRORS.includes(this.status);
  }
}

// The signal also ends reading the body, so an answer that stalls halfway counts as no answer.
async function request<T>(method: string, path: string, body?: unknown, timeoutMs = method === "GET" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  const [offlineMessage, timeoutMessage] = method === "GET" ? [READ_OFFLINE_MESSAGE, READ_TIMEOUT_MESSAGE] : [OFFLINE_MESSAGE, WRITE_TIMEOUT_MESSAGE];
  try {
    const res = await fetch(new URL(path, document.baseURI), {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    if (!res.ok) throw await errorOf(res, offlineMessage);
    return (res.status === 204 ? undefined : await res.json()) as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(signal.aborted ? timeoutMessage : offlineMessage, 0); // aborted, not the error's name: older WebViews name it differently
  }
}

async function errorOf(res: Response, offlineMessage: string): Promise<ApiError> {
  const data = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const code = typeof data.error === "string" ? data.error : "";
  const message =
    MESSAGES[code] ??
    (GATEWAY_ERRORS.includes(res.status) ? offlineMessage : null) ??
    (res.status === 400
      ? "Eingabe ungültig."
      : res.status === 401
        ? "Kein Nutzer: Die App läuft nur über Home Assistant."
        : res.status === 404
          ? "Nicht gefunden. Bitte neu laden."
          : "Unerwarteter Fehler.");
  return new ApiError(message, res.status, data);
}

const enc = encodeURIComponent;

export const getMe = () => request<Me>("GET", "api/me");
export const setSex = (sex: Sex | null) => request<Me>("PATCH", "api/me", { sex });

// Access tokens for the MCP endpoint. The plain token is only in the answer of creation.
export const getMcpInfo = () => request<McpInfo>("GET", "api/mcp");
export const listTokens = () => request<ApiToken[]>("GET", "api/tokens");
export const createToken = (name: string, scope: TokenScope) => request<CreatedToken>("POST", "api/tokens", { name, scope });
export const revokeToken = (id: string) => request<void>("DELETE", `api/tokens/${enc(id)}`);

// The whole catalog incl. archived ones; the client searches it itself (searchCatalog in logic/catalog.ts).
export const listExercises = () => request<Exercise[]>("GET", "api/exercises");
export const createExercise = (e: ExerciseInput) => request<Exercise>("POST", "api/exercises", e);
export const getExercise = (id: string) => request<Exercise>("GET", `api/exercises/${enc(id)}`);
// Fields left out stay; `aliases` replaces the whole list.
export const updateExercise = (id: string, p: ExercisePatch) => request<Exercise>("PATCH", `api/exercises/${enc(id)}`, p);
// Only for exercises never used (409 "exercise in use" otherwise: archive instead).
export const deleteExercise = (id: string) => request<void>("DELETE", `api/exercises/${enc(id)}`);
// Sets by session, newest first; `before` (a started_at) pages further back.
export const exerciseHistory = (id: string, before: string | undefined, limit: number) =>
  request<HistoryEntry[]>(
    "GET",
    `api/exercises/${enc(id)}/history?${new URLSearchParams({ limit: String(limit), ...(before ? { before } : {}) })}`,
  );

// Newest first; `before` (a started_at) pages further back.
export const listSessions = (limit: number, before?: string) =>
  request<SessionSummary[]>("GET", `api/sessions?${new URLSearchParams({ limit: String(limit), ...(before ? { before } : {}) })}`);
// ended_at: entered afterwards, done at once (an open session keeps running).
export const createSession = (s: { title?: string | null; started_at?: string; ended_at?: string } = {}) =>
  request<SessionTree>("POST", "api/sessions", s);
export const getSession = (id: string) => request<SessionTree>("GET", `api/sessions/${enc(id)}`);
// ended_at null reopens; fields left out stay.
export const updateSession = (id: string, p: SessionPatch) => request<SessionTree>("PATCH", `api/sessions/${enc(id)}`, p);
// planned: what becomes of the planned session(s) done only by this session; without it the server's default applies.
export const deleteSession = (id: string, planned?: PlannedAfterDelete) =>
  request<void>("DELETE", `api/sessions/${enc(id)}${planned ? `?planned=${planned}` : ""}`);

// Block changes answer with the whole session.
export const addBlock = (sessionId: string, exerciseId: string) =>
  request<SessionTree>("POST", `api/sessions/${enc(sessionId)}/blocks`, { exercise_id: exerciseId });
export const setBlockOrder = (sessionId: string, blockIds: string[]) =>
  request<SessionTree>("PUT", `api/sessions/${enc(sessionId)}/block-order`, { block_ids: blockIds });
export const addExerciseToBlock = (blockId: string, exerciseId: string) =>
  request<SessionTree>("POST", `api/blocks/${enc(blockId)}/exercises`, { exercise_id: exerciseId });
export const addRound = (blockId: string, sets: (NewSet & { block_exercise_id: string })[]) =>
  request<SessionTree>("POST", `api/blocks/${enc(blockId)}/rounds`, { sets }, SET_TIMEOUT_MS);
export const deleteBlock = (blockId: string) => request<SessionTree>("DELETE", `api/blocks/${enc(blockId)}`);
export const updateBlockExercise = (blockExerciseId: string, patch: { note?: string | null; exercise_id?: string }) =>
  request<SessionTree>("PATCH", `api/block-exercises/${enc(blockExerciseId)}`, patch);
export const removeBlockExercise = (blockExerciseId: string) =>
  request<SessionTree>("DELETE", `api/block-exercises/${enc(blockExerciseId)}`);

export const addSets = (blockExerciseId: string, sets: NewSet[]) =>
  request<SetLog[]>("POST", `api/block-exercises/${enc(blockExerciseId)}/sets`, { sets }, SET_TIMEOUT_MS);
export const updateSet = (id: string, s: SetInput) => request<SetLog>("PATCH", `api/sets/${enc(id)}`, s, SET_TIMEOUT_MS);
export const deleteSet = (id: string) => request<void>("DELETE", `api/sets/${enc(id)}`, undefined, SET_TIMEOUT_MS);

export const listPrograms = () => request<ProgramSummary[]>("GET", "api/programs");
// dryRun: the server checks the file and reports what it would create, without creating it.
export const importProgram = (file: unknown, dryRun: boolean) => 
  request<ImportResult>("POST", "api/programs/import", { file, dry_run: dryRun }, IMPORT_TIMEOUT_MS);
export const getProgram = (id: string) => request<ProgramTree>("GET", `api/programs/${enc(id)}`);
// skipped: true skips the planned session, false takes it back.
export const skipPlannedSession = (id: string, skipped: boolean) =>
  request<ProgramTree>("PATCH", `api/planned-sessions/${enc(id)}`, { skipped });
// Plan changes answer with the whole program, which replaces what the client shows.
export const createProgram = (name: string, startDate: string) =>
  request<ProgramTree>("POST", "api/programs", { name, start_date: startDate });
export const updateProgram = (id: string, patch: { name?: string; shared?: boolean; start_date?: string; archived?: boolean }) =>
  request<ProgramTree>("PATCH", `api/programs/${enc(id)}`, patch);
export const joinProgram = (id: string, startDate: string, startPlannedSessionId?: string) =>
  request<ProgramTree>("POST", `api/programs/${enc(id)}/join`, { start_date: startDate, start_planned_session_id: startPlannedSessionId });
// A private copy of a program one may read (joined or only shared); archive_source also archives the original for oneself.
// start_planned_session_id makes it a fork: what lies before is taken over as done or skipped.
export const duplicateProgram = (id: string, body: { name: string; start_date: string; archive_source?: boolean; start_planned_session_id?: string }) =>
  request<ProgramTree>("POST", `api/programs/${enc(id)}/duplicate`, body);
export const leaveProgram = (id: string) => request<void>("DELETE", `api/programs/${enc(id)}/membership`);
export const deleteProgram = (id: string) => request<void>("DELETE", `api/programs/${enc(id)}`);
// copyOf: the week to copy (its sessions and lines); without it the week is empty.
export const addWeek = (programId: string, week: { phase?: string | null; deload?: boolean; copy_of?: string }) =>
  request<ProgramTree>("POST", `api/programs/${enc(programId)}/weeks`, week);
export const updateWeek = (id: string, patch: { phase?: string | null; deload?: boolean }) =>
  request<ProgramTree>("PATCH", `api/weeks/${enc(id)}`, patch);
export const updatePhase = (id: string, patch: { name?: string; note?: string | null }) => request<ProgramTree>("PATCH", `api/phases/${enc(id)}`, patch);
export const deletePhase = (id: string) => request<ProgramTree>("DELETE", `api/phases/${enc(id)}`);
export const deleteWeek = (id: string) => request<ProgramTree>("DELETE", `api/weeks/${enc(id)}`);
export const addPlannedSession = (weekId: string, label: string) => request<ProgramTree>("POST", `api/weeks/${enc(weekId)}/sessions`, { label });
export const renamePlannedSession = (id: string, label: string) => request<ProgramTree>("PATCH", `api/planned-sessions/${enc(id)}`, { label });
export const deletePlannedSession = (id: string) => request<ProgramTree>("DELETE", `api/planned-sessions/${enc(id)}`);
export const addPlanItem = (plannedId: string, body: ItemBody) => request<ProgramTree>("POST", `api/planned-sessions/${enc(plannedId)}/items`, body);
export const updatePlanItem = (id: string, body: ItemBody) => request<ProgramTree>("PATCH", `api/planned-items/${enc(id)}`, body);
export const deletePlanItem = (id: string) => request<ProgramTree>("DELETE", `api/planned-items/${enc(id)}`);
export const setItemOrder = (plannedId: string, itemIds: string[]) =>
  request<ProgramTree>("PUT", `api/planned-sessions/${enc(plannedId)}/item-order`, { item_ids: itemIds });
// With times it is entered afterwards (done at once); without it starts now and ends an open session.
export const startPlannedSession = (id: string, times: { started_at?: string; ended_at?: string } = {}) =>
  request<SessionTree>("POST", `api/planned-sessions/${enc(id)}/start`, times);

export const listTests = (exerciseId: string) => request<ExerciseTest[]>("GET", `api/exercises/${enc(exerciseId)}/tests`);
export const createTest = (exerciseId: string, t: TestInput) => request<ExerciseTest>("POST", `api/exercises/${enc(exerciseId)}/tests`, t);
export const deleteTest = (id: string) => request<void>("DELETE", `api/tests/${enc(id)}`);
