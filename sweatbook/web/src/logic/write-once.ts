// Writes that must not happen twice (starting a session, adding an exercise, …). When the answer is lost, the server may
// still have done it: SQLite runs in the server's only thread, so an answered read shows every write that had arrived.
// So after a lost answer the current state is fetched and searched for the write, before anything is sent again.

export class UnconfirmedError extends Error {
  constructor(readonly unknown: boolean) {
    super(
      unknown
        ? "Keine Antwort vom Server. Ob es gespeichert ist, ist noch offen. Beim nächsten Versuch sieht die App zuerst nach und legt nichts doppelt an."
        : "Keine Antwort vom Server, und im aktuellen Stand fehlt die Änderung. Bitte noch einmal versuchen.",
    );
  }
}

const answerLost = (e: unknown) => e instanceof Error && (e as { offline?: boolean }).offline === true;

export function createWriteOnce() {
  const unknown = new Set<string>(); // keys whose last write may or may not have arrived

  // Looks for the write in the current state; null = it is not there. When looking fails, the outcome stays unknown.
  async function settle<T>(key: string, find: () => Promise<T | null>): Promise<T | null> {
    unknown.add(key);
    let found: T | null;
    try {
      found = await find();
    } catch {
      throw new UnconfirmedError(true);
    }
    unknown.delete(key);
    return found;
  }

  // key: what the write changes. find: fetches the current state and gives the write's result if it is in it.
  return async function writeOnce<T>(key: string, write: () => Promise<T>, find: () => Promise<T | null>): Promise<T> {
    const earlier = unknown.has(key) ? await settle(key, find) : null;
    if (earlier !== null) return earlier;
    try {
      return await write();
    } catch (e) {
      if (!answerLost(e)) throw e;
    }
    const arrived = await settle(key, find);
    if (arrived === null) throw new UnconfirmedError(false);
    return arrived;
  };
}
