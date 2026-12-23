import { untrack } from "svelte";
import { ApiError } from "./api";
import { app, message, whileRunning } from "./store.svelte";

const retries = new Set<() => Promise<void>>(); // the loads of the page on screen

// "Neu laden" in the offline notice: Home Assistant's app has no reload button of its own.
export const retryLoads = () => retries.forEach((retry) => void retry());

// What a page (or sheet) fetches when it opens; call it while the component is set up. hasCopy: whether a stored copy is on
// screen meanwhile, then a missing connection is only a notice. A failure after the page was left is nobody's business.
export function pageLoad(load: () => Promise<void>, hasCopy: () => boolean = () => false) {
  let status = $state<"loading" | "done" | "failed">("loading");
  let error = $state("");
  let current = 0;
  let madeStale = false;

  function fail(e: unknown) {
    status = "failed";
    error = message(e);
    if (!hasCopy()) return;
    if (!(e instanceof ApiError && e.offline)) app.error = error;
    else if (!app.stale) app.stale = madeStale = true;
  }

  async function run() {
    const mine = ++current;
    status = "loading";
    try {
      await whileRunning(load);
      if (mine !== current) return;
      status = "done";
      app.stale = false;
    } catch (e) {
      if (mine === current) fail(e);
    }
  }

  $effect(() => {
    untrack(run);
    retries.add(run);
    return () => {
      current++;
      retries.delete(run);
      if (madeStale) app.stale = false;
    };
  });

  return {
    get done() {
      return status === "done";
    },
    get error() {
      return status === "failed" ? error : "";
    },
    retry: run,
  };
}

export type PageLoad = ReturnType<typeof pageLoad>;
