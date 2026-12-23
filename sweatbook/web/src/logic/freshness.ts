// Decides whether the answer of a load may still be shown. Answers arrive in any order on a bad network: one that was
// asked for before a newer load or before a change of the same data would put old data over new.
export function createFreshness() {
  let loads = 0;
  let changes = 0;
  return {
    // The data on screen was changed by something newer than a running load.
    changed: () => void changes++,
    // Nobody waits for the running load any more.
    cancel: () => void loads++,
    // null = overtaken by a newer load or cancelled.
    async load<T>(get: () => Promise<T>): Promise<T | null> {
      const mine = ++loads;
      try {
        for (;;) {
          const seen = changes;
          const answer = await get();
          if (mine !== loads) return null;
          if (seen === changes) return answer;
        }
      } catch (e) {
        if (mine !== loads) return null;
        throw e;
      }
    },
  };
}
