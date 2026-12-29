import type { SessionBlock } from "../types.ts";
import { plannedSetCount } from "./plan.ts";

// A logged set is done (no ticks), so a block's state follows from where sets are and from the plan: a block with all its
// planned sets is done at once. Otherwise the last block with sets is the one being worked on, earlier ones with sets are
// done, the others are open.
// Once the session has ended nothing is being worked on any more, so every block with sets is done.
export type BlockStatus = "done" | "current" | "open";

const hasSets = (block: SessionBlock) => block.exercises.some((e) => e.sets.length > 0);

// Same count as "Geplante Sätze erledigt" on the exercise page. An exercise without a plan has no end to reach.
const allPlannedSets = (block: SessionBlock) =>
  block.exercises.every((e) => e.planned !== null && e.sets.length >= plannedSetCount(e.planned));

const lastWithSets = (blocks: SessionBlock[]): number => blocks.findLastIndex(hasSets);

export function blockStatus(blocks: SessionBlock[], index: number, ended = false): BlockStatus {
  const block = blocks[index]!;
  if (!hasSets(block)) return "open";
  return ended || allPlannedSets(block) || index < lastWithSets(blocks) ? "done" : "current";
}

export const doneCount = (blocks: SessionBlock[], ended = false) =>
  blocks.filter((_, i) => blockStatus(blocks, i, ended) === "done").length;

// "Weiter" on the overview: back to the last block with sets, or the first one when nothing is logged yet. When that block
// is done in a running session, on to the next open one: first those after it, then skipped ones before it.
export function overviewTarget(blocks: SessionBlock[], ended = false): SessionBlock | null {
  const last = lastWithSets(blocks);
  const block = blocks[last] ?? blocks[0] ?? null;
  if (ended || last === -1 || blockStatus(blocks, last) !== "done") return block;
  return blocks[last + 1] ?? blocks.find((b) => !hasSets(b)) ?? block;
}

// "Weiter" on an exercise page: the next block in order; null after the last one.
export function nextBlock(blocks: SessionBlock[], blockId: string): SessionBlock | null {
  const index = blocks.findIndex((b) => b.id === blockId);
  return index === -1 ? null : (blocks[index + 1] ?? null);
}

// Within a superset round the next set is due at the first exercise with the fewest sets (A2 after A1, then A1 again).
export function nextInRound(exercises: { sets: unknown[] }[]): number {
  const fewest = Math.min(...exercises.map((e) => e.sets.length));
  return Math.max(0, exercises.findIndex((e) => e.sets.length === fewest));
}
