import { version } from "$app/env";
import { load, remove, save } from "./storage";
import type { Exercise, Me, ProgramSummary, SessionSummary, SessionTree } from "./types";

// Copies of server data, shown at once while the server is asked again. All belong to the stored user ("me").
type Copies = { me: Me; session: SessionTree; sessions: SessionSummary[]; programs: ProgramSummary[]; catalog: Exercise[] };
const KEYS: (keyof Copies)[] = ["me", "session", "sessions", "programs", "catalog"];

// A copy counts only for the build that wrote it: after an update the pages may expect other fields.
type Stored<T> = { build: string; data: T };

export function loadCopy<K extends keyof Copies>(key: K): Copies[K] | null {
  const stored = load<Partial<Stored<Copies[K]>>>(key);
  return stored?.build === version ? (stored.data ?? null) : null;
}

export const saveCopy = <K extends keyof Copies>(key: K, data: Copies[K]) => save(key, { build: version, data } satisfies Stored<Copies[K]>);

export const removeCopy = (key: keyof Copies) => remove(key);
export const removeAllCopies = () => KEYS.forEach(remove);
