<script lang="ts">
  import { RPE_STEPS } from "./logic/rpe";

  // How hard a set felt, one tap. Tapping the chosen step again takes the rating back.
  let { value, label, onpick }: { value: number | null; label: string; onpick: (rpe: number | null) => void } = $props();
</script>

<div class="rpe" role="group" aria-label="RPE {label}">
  <span class="name" aria-hidden="true">RPE</span>
  {#each RPE_STEPS as step (step.value)}
    <button
      type="button"
      aria-pressed={value === step.value}
      aria-label="RPE {step.value}, {step.label}: {step.meaning}"
      onclick={() => onpick(value === step.value ? null : step.value)}
    >
      <span class="value">{step.value}</span>
      <span class="word">{step.label}</span>
    </button>
  {/each}
</div>

<style>
  .rpe {
    display: grid;
    grid-template-columns: 24px repeat(5, minmax(0, 1fr)); /* the name sits below the set number, as wide as in .set-grid */
    align-items: center;
    gap: 6px;
  }
  .name {
    font: 700 13px/1 var(--display);
    color: var(--muted);
    text-align: center;
  }
  button {
    min-height: var(--tap);
    padding: 4px 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    border: 1.5px solid var(--line-strong);
    border-radius: var(--radius-field);
    background: transparent;
    color: var(--muted);
  }
  button[aria-pressed="true"] {
    background: var(--accent);
    border-color: var(--accent-ink);
    color: var(--on-accent);
  }
  .value {
    font: 800 18px/1 var(--display);
  }
  .word {
    font-size: 11px;
    line-height: 1;
    font-weight: 600;
  }
</style>
