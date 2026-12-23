import assert from "node:assert/strict";
import { test } from "node:test";
import { createExercise, listExercises } from "../src/data/exercises.ts";
import { matchedAlias, searchCatalog, withExercise, withUsage } from "../web/src/logic/catalog.ts";
import type { Exercise, SessionTree } from "../web/src/types.ts";
import { openDb } from "../src/db.ts";
import { addBlock } from "../src/data/blocks.ts";
import { createSession } from "../src/data/sessions.ts";
import { resolveUser } from "../src/data/users.ts";

const ex = (id: string, name: string, aliases: string[] = [], last_used_at: string | null = null): Exercise => ({
  id, name, aliases, last_used_at, fields: ["weight", "reps"], muscles: { primary: [], secondary: [] }, note: null, archived: false,
});
const names = (list: { name: string }[]) => list.map((e) => e.name);

test("the client finds the same exercises in the same order as the server", () => {
  const db = openDb(":memory:");
  const user = resolveUser(db, "ha-1", "Test");
  const made = [
    createExercise(db, user.id, { name: "Überzüge", fields: ["reps"] }),
    createExercise(db, user.id, { name: "Bankdrücken", fields: ["weight", "reps"], aliases: ["Bench Press", "ÜBUNG eins"] }),
    createExercise(db, user.id, { name: "zercher Squat", fields: ["weight", "reps"] }),
    createExercise(db, user.id, { name: "Ausfallschritt", fields: ["reps"] }),
    createExercise(db, user.id, { name: "Klimmzug", fields: ["reps"], aliases: ["Pull  Up"] }),
  ];
  for (const [i, day] of [[4, "01"], [2, "03"]] as const) {
    const session = createSession(db, user.id, { started_at: `2026-01-${day}T10:00:00.000Z` });
    addBlock(db, user.id, session.id, made[i]!.id);
  }
  const shuffled = [...listExercises(db, user.id)].reverse() as Exercise[];
  assert.deepEqual(names(searchCatalog(shuffled, "")).slice(0, 2), ["zercher Squat", "Klimmzug"], "recently used first");
  for (const query of ["", "  ", "über", "ÜB", "BENCH", "pull up", "pull   up", "s", "nichts"])
    assert.deepEqual(names(searchCatalog(shuffled, query)), names(listExercises(db, user.id, query)), `query "${query}"`);
  db.close();
});

test("the alias is named only when the name itself does not match", () => {
  const bench = ex("1", "Bankdrücken", ["Bench Press", "Übung eins"]);
  assert.equal(matchedAlias(bench, "ÜBUNG"), "Übung eins");
  assert.equal(matchedAlias(bench, "bank"), undefined);
  assert.equal(matchedAlias(bench, " "), undefined);
});

test("a saved exercise replaces its old version or joins the catalog", () => {
  const catalog = [ex("1", "Dips"), ex("2", "Rudern")];
  assert.deepEqual(names(withExercise(catalog, ex("2", "Rudern eng"))), ["Dips", "Rudern eng"]);
  assert.deepEqual(names(withExercise(catalog, ex("3", "Curl"))), ["Dips", "Rudern", "Curl"]);
});

test("the exercises of a session count as used at its start, never earlier than known", () => {
  const catalog = [ex("1", "Dips", [], "2026-01-05T10:00:00.000Z"), ex("2", "Rudern"), ex("3", "Curl")];
  const session = { started_at: "2026-01-03T10:00:00.000Z", blocks: [{ exercises: [{ exercise: { id: "1" } }, { exercise: { id: "2" } }] }] } as unknown as SessionTree;
  assert.deepEqual(withUsage(catalog, session).map((e) => e.last_used_at), ["2026-01-05T10:00:00.000Z", "2026-01-03T10:00:00.000Z", null]);
});
