import * as api from "./api";
import { ApiError } from "./api";
import {
  dismiss as withoutRefusal,
  EMPTY_OUTBOX,
  enqueue,
  refuse,
  requeue,
  sentElsewhere,
  settle,
  withoutExercises,
  withoutSession,
  type Operation,
  type Outbox,
} from "./logic/outbox";
import { createSender } from "./logic/sender";
import { load, save } from "./storage";

// Sends changes to sets in the background. The queue is kept in localStorage until the server has confirmed it, one
// queue per user. The rules are in logic/outbox and logic/sender; this file ties them to the browser.

let box = $state.raw<Outbox>(EMPTY_OUTBOX);
let userId: string | null = null;
let stored = true; // the storage took the last write; if not, only this page knows the queue

export const state = {
  get operations() {
    return box.operations;
  },
  get refused() {
    return box.refused;
  },
};

type Listener = { onChange: () => void; onSent: (operation: Operation) => void };
let listener: Listener = { onChange: () => {}, onSent: () => {} };
export const listen = (l: Listener) => void (listener = l);

const storageKey = () => `outbox:${userId}`;

// Another tab may have changed the stored queue. localStorage is synchronous, so reading it right before every write
// is enough to not overwrite that tab's entries (the Web Locks API is missing on plain http).
function readStored() {
  const other = stored ? load<Outbox>(storageKey()) : null;
  if (!other) return;
  const sent = sentElsewhere(box.operations, other);
  box = other;
  sent.forEach(listener.onSent);
}

function change(edit: (box: Outbox) => Outbox) {
  readStored();
  box = edit(box);
  stored = save(storageKey(), box);
}

function changeAndShow(edit: (box: Outbox) => Outbox) {
  change(edit);
  listener.onChange();
}

const sender = createSender<Operation>({
  next: () => box.operations[0],
  send,
  onSent: (operation) => {
    change((b) => settle(b, operation.id));
    listener.onSent(operation);
  },
  onRefused: (operation, error) => changeAndShow((b) => refuse(b, operation.id, (error as Error).message)),
  schedule: (run, delayMs) => {
    const timer = setTimeout(run, delayMs);
    return () => clearTimeout(timer);
  },
});

export function open(id: string) {
  if (id === userId) return;
  userId = id;
  box = load<Outbox>(storageKey()) ?? EMPTY_OUTBOX;
  listener.onChange();
  sender.retryNow();
}

export function add(operation: Operation) {
  changeAndShow((b) => enqueue(b, operation));
  sender.wake();
}
export const dropExercises = (blockExerciseIds: string[]) => changeAndShow((b) => withoutExercises(b, blockExerciseIds));
export const dropSession = (sessionId: string) => changeAndShow((b) => withoutSession(b, sessionId));

export const dismiss = (operationId: string) => changeAndShow((b) => withoutRefusal(b, operationId));
export function retryRefused(operationId: string) {
  changeAndShow((b) => requeue(b, operationId));
  sender.wake();
}

// --- Requests

// Longer than the server's worst stalls, so a slow answer is waited for and only a dead connection is given up.
const SEND_TIMEOUT_MS = 60_000;
const HTTP_NOT_FOUND = 404;
const HTTP_UNAUTHORIZED = 401;

function withTimeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ApiError("Keine Antwort.", 0)), SEND_TIMEOUT_MS);
  });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

// The page may have started offline with the last known user, or the login may have changed after a 401. Somebody
// else's session would refuse this queue for good, so ask who it is before the first request.
let userConfirmed = false;
async function confirmUser() {
  if (userConfirmed) return;
  const me = await api.getMe();
  if (me.id !== userId) {
    location.reload(); // starts over as the new user; this queue waits for its owner
    throw new ApiError("Anderer Nutzer.", HTTP_UNAUTHORIZED);
  }
  userConfirmed = true;
}

async function send(operation: Operation) {
  try {
    await withTimeout(confirmUser());
    await withTimeout(request(operation));
  } catch (e) {
    if (e instanceof ApiError && e.status === HTTP_UNAUTHORIZED) userConfirmed = false;
    throw e;
  }
}

function request(operation: Operation): Promise<unknown> {
  switch (operation.kind) {
    case "add-sets":
      return api.addSets(operation.exercise.id, operation.sets);
    case "add-round":
      return api.addRound(
        operation.blockId,
        operation.parts.flatMap((part) => part.sets.map((set) => ({ ...set, block_exercise_id: part.exercise.id }))),
      );
    case "update-set": {
      const { id, ...values } = operation.set;
      return api.updateSet(id, values);
    }
    case "delete-set":
      return api.deleteSet(operation.set.id).catch(ignoreNotFound);
  }
}

// Deleted already: an earlier try got through, or another device was faster.
function ignoreNotFound(e: unknown) {
  if (!(e instanceof ApiError && e.status === HTTP_NOT_FOUND)) throw e;
}

window.addEventListener("online", sender.retryNow);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") sender.retryNow();
});
// Fires only for writes of other tabs.
window.addEventListener("storage", () => {
  if (!userId) return;
  readStored();
  listener.onChange();
  sender.wake();
});
