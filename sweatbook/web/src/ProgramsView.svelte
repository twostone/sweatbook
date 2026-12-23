<script lang="ts">
  import TopBar from "./TopBar.svelte";
  import Icon from "./Icon.svelte";
  import * as api from "./api";
  import { goUp, navigate, pageWatch, paths } from "./router.svelte";
  import { pageLoad } from "./page-load.svelte";
  import { guard } from "./store.svelte";
  import LoadStatus from "./LoadStatus.svelte";
  import DuplicateForm from "./DuplicateForm.svelte";
  import { PROGRAM_NAME_MAX, joinStartDate } from "./logic/plan";
  import type { ProgramSummary } from "./types";

  // The programs (plans): progress and the next workout. Opening one shows its weeks.
  let programs = $state<ProgramSummary[]>([]);

  // A new empty program: name and the Monday of week 1 (the coming one by default).
  let creating = $state(false);
  let newName = $state("");
  let newStart = $state(joinStartDate(1));
  let busy = $state(false);
  async function create() {
    const stillHere = pageWatch();
    busy = true;
    await guard(async () => {
      const created = await api.createProgram(newName.trim(), newStart);
      if (stillHere()) navigate(paths.program(created.id));
    });
    busy = false;
  }

  const load = pageLoad(async () => {
    programs = await api.listPrograms();
  });

  const active = $derived(programs.filter((p) => p.joined && !p.archived));
  const archived = $derived(programs.filter((p) => p.joined && p.archived));
  const offered = $derived(programs.filter((p) => !p.joined));

  // Taking up a shared program: pick the entry (earlier planned sessions count as skipped) and a start of one's own.
  let joining = $state<string | null>(null);
  let entryId = $state("");
  let joinStart = $state("");
  const entryWeek = (p: ProgramSummary, id: string) => p.outline?.find((e) => e.id === id)?.week ?? 1;
  // A shared program can also be copied without joining: a private program to change freely.
  let copying = $state<string | null>(null);
  function openJoin(p: ProgramSummary) {
    copying = null;
    joining = p.id;
    entryId = p.outline?.[0]?.id ?? "";
    joinStart = joinStartDate(entryWeek(p, entryId));
  }
  async function join(p: ProgramSummary) {
    const stillHere = pageWatch();
    busy = true;
    await guard(async () => {
      await api.joinProgram(p.id, joinStart, entryId || undefined);
      if (stillHere()) navigate(paths.program(p.id));
    });
    busy = false;
  }
</script>

{#snippet card(p: ProgramSummary)}
  <a
    class="card program"
    href={paths.program(p.id)}
    onclick={(e) => {
      e.preventDefault();
      navigate(paths.program(p.id));
    }}
  >
    <span class="name">{p.name}</span>
    {#if p.shared}<span class="muted">{p.owned ? "Mit allen geteilt" : `Geteilt von ${p.owner_name ?? "einem anderen Nutzer"}`}</span>{/if}
    <span class="muted">{p.done} von {p.total} Einheiten</span>
    {#if p.next}
      <span class="num-text">Nächstes: Woche {p.next.week} · {p.next.label}</span>
    {:else if p.total > 0}
      <span class="num-text">Abgeschlossen</span>
    {/if}
  </a>
{/snippet}

<div class="page">
  <TopBar label="Start" backLabel="Zum Start" onback={() => goUp(paths.start())} />
  <main>
    <h1 class="display page-title">Pläne</h1>
    {#if creating}
      <form class="card create" onsubmit={(e) => { e.preventDefault(); create(); }}>
        <label>Name<input class="field" bind:value={newName} maxlength={PROGRAM_NAME_MAX} required /></label>
        <label>Start (Montag von Woche 1)<input class="field" type="date" bind:value={newStart} required /></label>
        <div class="pair">
          <button type="button" class="btn" onclick={() => (creating = false)}>Abbrechen</button>
          <button type="submit" class="btn strong" disabled={busy || !newName.trim()}>Anlegen</button>
        </div>
      </form>
    {/if}
    {#each active as p (p.id)}
      {@render card(p)}
    {:else}
      {#if load.done}<p class="muted none">Noch kein Plan. Importiere eine Plandatei.</p>{:else}<LoadStatus {load} />{/if}
    {/each}
    {#if offered.length}
      <h2 class="label section">Geteilt</h2>
      {#each offered as p (p.id)}
        <div class="card program">
          <span class="name">{p.name}</span>
          <span class="muted">Von {p.owner_name ?? "einem anderen Nutzer"} · {p.total} Einheiten</span>
          {#if joining === p.id}
            <form class="create" onsubmit={(e) => { e.preventDefault(); join(p); }}>
              {#if p.outline?.length}
                <label>
                  Einstieg bei
                  <select class="field" bind:value={entryId} onchange={() => (joinStart = joinStartDate(entryWeek(p, entryId)))}>
                    {#each p.outline as e (e.id)}
                      <option value={e.id}>Woche {e.week} · {e.label}</option>
                    {/each}
                  </select>
                </label>
              {/if}
              <label>Start (Montag von Woche 1)<input class="field" type="date" bind:value={joinStart} required /></label>
              <div class="pair">
                <button type="button" class="btn" onclick={() => (joining = null)}>Abbrechen</button>
                <button type="submit" class="btn strong" disabled={busy || !joinStart}>Beitreten</button>
              </div>
            </form>
          {:else if copying === p.id}
            <DuplicateForm source={p} entries={p.outline ?? []} oncopy={(copy) => navigate(paths.program(copy.id))} oncancel={() => (copying = null)} />
          {:else}
            <div class="pair">
              <button type="button" class="btn" disabled={busy} onclick={() => { joining = null; copying = p.id; }}>Kopieren</button>
              <button type="button" class="btn strong" disabled={busy} onclick={() => openJoin(p)}>Hinzufügen</button>
            </div>
          {/if}
        </div>
      {/each}
    {/if}
    {#if archived.length}
      <h2 class="label section">Archiviert</h2>
      {#each archived as p (p.id)}
        {@render card(p)}
      {/each}
    {/if}
  </main>
  <footer>
    <button type="button" class="btn big grow" onclick={() => (creating = true)}><Icon name="plus" />Neu</button>
    <button type="button" class="btn big primary grow" onclick={() => navigate(paths.programImport())}>
      <Icon name="plus" />Importieren
    </button>
  </footer>
</div>

<style>
  .create {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .create label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-weight: 600;
    font-size: 14px;
  }
  .pair {
    display: flex;
    gap: 8px;
  }
  .pair .btn {
    flex: 1;
  }
  .program {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 14px;
  }
  .name {
    font: 800 22px/1 var(--display);
    text-transform: uppercase;
    overflow-wrap: anywhere;
  }
  .section {
    margin: 12px 4px 0;
  }
  .none {
    padding: 16px 4px;
  }
  .grow {
    flex: 1;
  }
</style>
