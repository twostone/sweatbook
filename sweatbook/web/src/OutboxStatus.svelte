<script lang="ts">
  import { statusText } from "./logic/outbox";
  import { state as outbox } from "./outbox.svelte";

  // Sits on the lower edge of the page's content without taking space or taps. It fades in late, so a server that
  // answers normally never makes it flash.
</script>

<div class="outbox-status" role="status">
  {#if outbox.operations.length}<span>{statusText(outbox.operations)}</span>{/if}
</div>

<style>
  .outbox-status {
    position: relative;
    height: 0;
    flex: none;
    pointer-events: none;
  }
  span {
    position: absolute;
    bottom: 4px;
    left: 50%;
    transform: translateX(-50%);
    padding: 4px 12px;
    border-radius: 14px;
    background: var(--strong);
    color: var(--on-strong);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    animation: appear 0.2s 1.5s both;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
