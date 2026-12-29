<script lang="ts">
  import { RPE_STEPS } from "./logic/rpe";

  // The RPE of a set as a button; a tap opens the steps with what they mean in a popover. The browser's own popover
  // brings the top layer, closing on a tap outside or Esc, and the button's expanded state.
  let { value, label, inReps, onpick }: { value: number | null; label: string; inReps: boolean; onpick: (rpe: number | null) => void } = $props();

  const id = $props.id();
  let popover: HTMLElement;

  function pick(rpe: number | null) {
    popover.hidePopover();
    if (rpe !== value) onpick(rpe);
  }
</script>

<button type="button" class="open" class:rated={value !== null} popovertarget="rpe-{id}" style:anchor-name="--rpe-{id}" aria-label="{label} RPE {value ?? 'nicht bewertet'}"
  >{value ?? "–"}</button
>
<div bind:this={popover} id="rpe-{id}" class="popover" popover="auto" role="group" aria-label="RPE {label}" style:position-anchor="--rpe-{id}">
  <p class="label title">Wie schwer war der Satz?</p>
  {#each RPE_STEPS as step (step.value)}
    <button type="button" class="step" aria-pressed={value === step.value} onclick={() => pick(step.value)}>
      <span class="value">{step.value}</span>
      <span class="text"><strong>{step.label}</strong><span class="meaning">{inReps ? step.reps : step.reserve}</span></span>
    </button>
  {/each}
  {#if value !== null}
    <button type="button" class="step clear" onclick={() => pick(null)}>Bewertung entfernen</button>
  {/if}
</div>

<style>
  .open {
    width: 100%;
    height: var(--field-h);
    padding: 0;
    border: 1.5px solid var(--line-strong);
    border-radius: var(--radius-field);
    background: transparent;
    color: var(--muted);
    font: 800 24px var(--display);
  }
  .open.rated,
  .step[aria-pressed="true"] {
    background: var(--accent);
    border-color: var(--accent-ink);
    color: var(--on-accent);
  }
  /* Without anchor positioning (older browsers) the browser centers the popover, which works as well. */
  .popover {
    width: min(276px, calc(100vw - 24px)); /* fits left of the button on a 360 px phone; wider, it could not flip up */
    padding: 10px;
    border: 1.5px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 8px 28px var(--scrim);
  }
  @supports (position-area: block-end) {
    .popover {
      inset: auto;
      margin: 6px 0;
      position-area: block-end span-inline-start;
      position-try-fallbacks: flip-block;
    }
  }
  .title {
    margin: 2px 4px 8px;
  }
  .step {
    width: 100%;
    min-height: 48px;
    padding: 4px 10px;
    display: flex;
    align-items: center;
    gap: 12px;
    border: 1.5px solid transparent;
    border-radius: var(--radius-field);
    background: transparent;
    color: var(--ink);
    text-align: left;
  }
  .value {
    width: 26px;
    flex: none;
    font: 800 24px/1 var(--display);
    text-align: center;
  }
  .text {
    display: flex;
    flex-direction: column;
    line-height: 1.2;
  }
  .meaning {
    font-size: 14px;
    color: var(--muted);
  }
  .step[aria-pressed="true"] .meaning {
    color: inherit;
  }
  .clear {
    justify-content: center;
    min-height: var(--tap);
    color: var(--muted);
    font-weight: 600;
  }
</style>
