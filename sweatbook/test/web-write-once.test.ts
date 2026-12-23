import assert from "node:assert/strict";
import { test } from "node:test";
import { createWriteOnce, UnconfirmedError } from "../web/src/logic/write-once.ts";

const lostAnswer = () => Object.assign(new Error("no answer"), { offline: true });
const refused = () => Object.assign(new Error("archived"), { offline: false });

// A server that stores the write and may lose its answer; `reachable` decides whether looking works.
function fakeServer() {
  const server = {
    stored: [] as string[],
    writes: 0,
    looks: 0,
    answers: true,
    arrives: true,
    reachable: true,
    write: async () => {
      server.writes++;
      if (server.arrives) server.stored.push("x");
      if (!server.answers) throw lostAnswer();
      return "answer";
    },
    find: async () => {
      server.looks++;
      if (!server.reachable) throw lostAnswer();
      return server.stored.length ? "found" : null;
    },
  };
  return server;
}

test("an answered write is just passed through, without looking", async () => {
  const s = fakeServer();
  assert.equal(await createWriteOnce()("k", s.write, s.find), "answer");
  assert.equal(s.looks, 0);
});

test("a refusal by the server is certain: it is thrown as it is", async () => {
  const s = fakeServer();
  await assert.rejects(createWriteOnce()("k", () => Promise.reject(refused()), s.find), /archived/);
  assert.equal(s.looks, 0);
});

test("a lost answer is looked up: the write that arrived counts as done", async () => {
  const s = fakeServer();
  s.answers = false;
  assert.equal(await createWriteOnce()("k", s.write, s.find), "found");
  assert.deepEqual(s.stored, ["x"]);
});

test("a write that did not arrive is reported as missing and may be sent again", async () => {
  const s = fakeServer();
  const writeOnce = createWriteOnce();
  s.answers = s.arrives = false;
  await assert.rejects(writeOnce("k", s.write, s.find), (e) => e instanceof UnconfirmedError && !e.unknown);
  s.answers = s.arrives = true;
  assert.equal(await writeOnce("k", s.write, s.find), "answer");
  assert.equal(s.looks, 1, "the first look settled it");
  assert.deepEqual(s.stored, ["x"]);
});

test("while the outcome is unknown, the next attempt looks first and never writes twice", async () => {
  const s = fakeServer();
  const writeOnce = createWriteOnce();
  s.answers = s.reachable = false;
  await assert.rejects(writeOnce("k", s.write, s.find), (e) => e instanceof UnconfirmedError && e.unknown);
  await assert.rejects(writeOnce("k", s.write, s.find), (e) => e instanceof UnconfirmedError && e.unknown);
  assert.equal(s.writes, 1, "nothing is sent before the state is known");
  s.reachable = true;
  assert.equal(await writeOnce("k", s.write, s.find), "found");
  assert.equal(s.writes, 1);
});

test("an unknown outcome concerns only its own key", async () => {
  const s = fakeServer();
  const writeOnce = createWriteOnce();
  s.answers = s.reachable = false;
  await assert.rejects(writeOnce("a", s.write, s.find));
  s.answers = true;
  assert.equal(await writeOnce("b", s.write, s.find), "answer");
});
