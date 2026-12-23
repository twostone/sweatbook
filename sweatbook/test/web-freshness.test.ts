import assert from "node:assert/strict";
import { test } from "node:test";
import { createFreshness } from "../web/src/logic/freshness.ts";

// Answers given by hand, in any order.
function requests() {
  const open: { resolve: (v: string) => void; reject: (e: Error) => void }[] = [];
  const get = () => new Promise<string>((resolve, reject) => open.push({ resolve, reject }));
  return { open, get };
}
const settled = () => new Promise((r) => setImmediate(r));

test("the answer of a load counts when nothing happened meanwhile", async () => {
  const { open, get } = requests();
  const load = createFreshness().load(get);
  open[0]!.resolve("a");
  assert.equal(await load, "a");
});

test("of two loads only the newer one counts, whatever order the answers come in", async () => {
  const { open, get } = requests();
  const f = createFreshness();
  const older = f.load(get);
  const newer = f.load(get);
  open[1]!.resolve("new");
  open[0]!.resolve("old");
  assert.equal(await newer, "new");
  assert.equal(await older, null);
});

test("an answer from before a change is thrown away and asked for again", async () => {
  const { open, get } = requests();
  const f = createFreshness();
  const load = f.load(get);
  f.changed();
  open[0]!.resolve("before the change");
  await settled();
  open[1]!.resolve("with the change");
  assert.equal(await load, "with the change");
});

test("a cancelled load gives nothing, neither its answer nor its failure", async () => {
  const { open, get } = requests();
  const f = createFreshness();
  const answered = f.load(get);
  f.cancel();
  open[0]!.resolve("late");
  assert.equal(await answered, null);
  const failed = f.load(get);
  f.cancel();
  open[1]!.reject(new Error("late"));
  assert.equal(await failed, null);
});

test("the failure of the current load is passed on", async () => {
  await assert.rejects(createFreshness().load(() => Promise.reject(new Error("down"))), /down/);
});
