import assert from "node:assert/strict";
import { test } from "node:test";
import { createSender, isRetryable, retryDelay } from "../web/src/logic/sender.ts";

const status = (code: number) => Object.assign(new Error(String(code)), { status: code });
const settled = () => new Promise((resolve) => setImmediate(resolve));

// A sender over a plain list, with a hand-cranked timer.
function setup(send: (item: string) => Promise<void>, items: string[] = []) {
  const queue = [...items];
  const sent: string[] = [];
  const refused: string[] = [];
  let timer: { run: () => void; delay: number } | null = null;
  const sender = createSender<string>({
    next: () => queue[0],
    send,
    onSent: (item) => void sent.push(queue.splice(queue.indexOf(item), 1)[0]!),
    onRefused: (item) => void refused.push(queue.splice(queue.indexOf(item), 1)[0]!),
    schedule: (run, delay) => {
      timer = { run, delay };
      return () => (timer = null);
    },
  });
  return { queue, sent, refused, sender, delay: () => timer?.delay ?? null, elapse: () => timer?.run() };
}

test("no answer, 5xx, 401 (expired ingress session), 408 and 429 are retried, refusals are not", () => {
  for (const e of [status(0), status(500), status(502), status(504), status(401), status(408), status(429), new SyntaxError("html")]) {
    assert.equal(isRetryable(e), true, e.message);
  }
  for (const code of [400, 403, 404, 409]) assert.equal(isRetryable(status(code)), false, String(code));
});

test("the delay doubles from one second up to half a minute", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 50].map(retryDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
});

test("sends in order, one at a time, also what is queued meanwhile", async () => {
  let running = 0;
  const s = setup(async () => {
    assert.equal(++running, 1);
    await settled();
    running--;
  }, ["a", "b"]);
  s.sender.wake();
  s.queue.push("c");
  s.sender.wake();
  s.sender.retryNow();
  for (let i = 0; i < 10; i++) await settled();
  assert.deepEqual(s.sent, ["a", "b", "c"]);
});

test("a failure keeps the head, waits longer each time and goes on in order", async () => {
  const failures = [status(0), status(401), status(503)];
  const s = setup(async () => {
    const failure = failures.shift();
    if (failure) throw failure;
  }, ["a", "b"]);
  const delays: (number | null)[] = [];
  s.sender.wake();
  for (let i = 0; i < 3; i++) {
    await settled();
    delays.push(s.delay());
    assert.deepEqual(s.queue, ["a", "b"]);
    s.elapse();
  }
  await settled();
  assert.deepEqual(delays, [1000, 2000, 4000]);
  assert.deepEqual(s.sent, ["a", "b"]);
  assert.equal(s.delay(), null);
});

test("a new entry does not shorten the wait, retryNow does and starts the delays over", async () => {
  let calls = 0;
  const s = setup(async () => {
    calls++;
    throw status(0);
  }, ["a"]);
  s.sender.wake();
  await settled();
  s.elapse();
  await settled();
  assert.deepEqual([calls, s.delay()], [2, 2000]);
  s.sender.wake();
  await settled();
  assert.equal(calls, 2);
  s.sender.retryNow();
  await settled();
  assert.deepEqual([calls, s.delay()], [3, 1000]);
});

test("a refusal does not block what follows", async () => {
  const s = setup(async (item) => {
    if (item === "bad") throw status(400);
  }, ["bad", "good"]);
  s.sender.wake();
  await settled();
  assert.deepEqual([s.refused, s.sent], [["bad"], ["good"]]);
});
