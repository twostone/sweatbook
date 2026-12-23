<script lang="ts">
  import { app } from "./store.svelte";

  // A thin bar at the top edge while the user waits for the server: in the page frame and in every sheet (a dialog covers
  // the page). It appears after a moment, so quick answers do not flicker. Takes no space, so nothing moves.
</script>

{#if app.running > 0}
  <div class="track" role="progressbar" aria-label="Lädt"><div class="bar"></div></div>
{/if}

<style>
  .track {
    --delay: 300ms;
    position: absolute;
    inset: 0 0 auto;
    z-index: 1;
    height: 4px;
    overflow: hidden;
    background: var(--line);
    visibility: hidden;
    animation: appear 0s var(--delay) forwards;
  }
  .bar {
    width: 40%;
    height: 100%;
    background: var(--accent-ink);
    animation: slide 1.2s var(--delay) infinite ease-in-out;
  }
  @keyframes appear {
    to {
      visibility: visible;
    }
  }
  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(250%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .bar {
      width: 100%;
      animation: none;
    }
  }
</style>
