// How hard a set felt (RPE), as offered for a set. The range mirrors MIN_RPE and MAX_RPE in src/schemas.ts.
// What is left in the tank is counted in reps; for time or distance (a hang, a carry) it is put in words.
export const RPE_STEPS: readonly { value: number; label: string; reps: string; reserve: string }[] = [
  { value: 6, label: "leicht", reps: "noch 4 oder mehr Wdh. möglich", reserve: "viel Reserve" },
  { value: 7, label: "locker", reps: "noch 3 Wdh. möglich", reserve: "deutlich Reserve" },
  { value: 8, label: "mittel", reps: "noch 2 Wdh. möglich", reserve: "etwas Reserve" },
  { value: 9, label: "schwer", reps: "noch 1 Wdh. möglich", reserve: "kaum Reserve" },
  { value: 10, label: "maximal", reps: "keine Wdh. mehr möglich", reserve: "keine Reserve" },
];

// " · RPE 8", or " · RPE 7–9" over several sets. Sets without a rating are left out, not counted as medium.
export function rpeSuffix(sets: { rpe?: number | null }[]): string {
  const rated = sets.flatMap((set) => set.rpe ?? []);
  if (rated.length === 0) return "";
  const [min, max] = [Math.min(...rated), Math.max(...rated)];
  return ` · RPE ${min === max ? min : `${min}–${max}`}`;
}
