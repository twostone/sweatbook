// How hard a set felt (RPE), as offered for a set. The range mirrors MIN_RPE and MAX_RPE in src/schemas.ts.
export const RPE_STEPS: readonly { value: number; label: string; meaning: string }[] = [
  { value: 6, label: "leicht", meaning: "4 oder mehr Wiederholungen übrig" },
  { value: 7, label: "locker", meaning: "3 Wiederholungen übrig" },
  { value: 8, label: "mittel", meaning: "2 Wiederholungen übrig" },
  { value: 9, label: "schwer", meaning: "1 Wiederholung übrig" },
  { value: 10, label: "maximal", meaning: "nichts mehr übrig" },
];

// " · RPE 8", or " · RPE 7–9" over several sets. Sets without a rating are left out, not counted as medium.
export function rpeSuffix(sets: { rpe?: number | null }[]): string {
  const rated = sets.flatMap((set) => set.rpe ?? []);
  if (rated.length === 0) return "";
  const [min, max] = [Math.min(...rated), Math.max(...rated)];
  return ` · RPE ${min === max ? min : `${min}–${max}`}`;
}
