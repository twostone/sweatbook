<script lang="ts">
  import { describeRefusal } from "./logic/outbox";
  import { dismiss, retryRefused, state as outbox } from "./outbox.svelte";

  // Changes to sets the server refused for good. They stay readable until the user has dealt with them.
</script>

{#each outbox.refused as refusal (refusal.operation.id)}
  <div class="error" role="alert">
    <span>{describeRefusal(refusal)} {refusal.reason}</span>
    <button type="button" class="link-btn" onclick={() => retryRefused(refusal.operation.id)}>Nochmal</button>
    <button type="button" class="link-btn" onclick={() => dismiss(refusal.operation.id)}>Verwerfen</button>
  </div>
{/each}

<style>
  .error {
    margin-top: 8px;
  }
</style>
