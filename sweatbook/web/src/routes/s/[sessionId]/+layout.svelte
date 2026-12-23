<script lang="ts">
  import { page } from "$app/state";
  import SessionGate from "../../../SessionGate.svelte";

  let { children } = $props();
</script>

{#key page.params.sessionId}
  <SessionGate sessionId={page.params.sessionId!}>{@render children()}</SessionGate>
{/key}
