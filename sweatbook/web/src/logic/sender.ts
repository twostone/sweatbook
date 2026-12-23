// Works through a queue: one request at a time, in order. What got no real answer is tried again after a growing
// pause, a refusal is handed over and does not hold up the rest. The queue itself belongs to the caller.

const FIRST_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;
export const retryDelay = (failures: number) => Math.min(FIRST_DELAY_MS * 2 ** failures, MAX_DELAY_MS);

const REQUEST_TIMEOUT = 408;
const TOO_MANY_REQUESTS = 429;
// Home Assistant answers 401 once the ingress session has expired; the same request works after signing in again.
const UNAUTHORIZED = 401;
const TEMPORARY = [UNAUTHORIZED, REQUEST_TIMEOUT, TOO_MANY_REQUESTS];

// An error without a status is no answer of the app either (network, timeout, a login page instead of JSON).
export function isRetryable(error: unknown): boolean {
  const status = (error as { status?: number }).status ?? 0;
  return status < 400 || status >= 500 || TEMPORARY.includes(status);
}

type Cancel = () => void;
export type SenderOptions<T> = {
  next: () => T | undefined; // the head of the queue; onSent and onRefused must take it out
  send: (item: T) => Promise<unknown>;
  onSent: (item: T) => void;
  onRefused: (item: T, error: unknown) => void;
  schedule: (run: () => void, delayMs: number) => Cancel;
};

export function createSender<T>({ next, send, onSent, onRefused, schedule }: SenderOptions<T>) {
  let sending = false;
  let failures = 0;
  let cancelRetry: Cancel | null = null;

  async function run() {
    if (sending) return;
    cancelRetry?.();
    cancelRetry = null;
    sending = true;
    try {
      for (let item = next(); item !== undefined; item = next()) {
        if (!(await attempt(item))) break;
      }
    } finally {
      sending = false;
    }
  }

  // Whether the item is dealt with, so the next one may go.
  async function attempt(item: T): Promise<boolean> {
    try {
      await send(item);
    } catch (error) {
      if (isRetryable(error)) {
        cancelRetry = schedule(run, retryDelay(failures++));
        return false;
      }
      onRefused(item, error);
      return true;
    }
    failures = 0;
    onSent(item);
    return true;
  }

  return {
    // Something was queued: start, unless a retry is already due (the server is struggling, more requests do not help).
    wake: () => {
      if (!cancelRetry) void run();
    },
    // The connection may be back: do not wait for the timer.
    retryNow: () => {
      failures = 0;
      void run();
    },
  };
}
