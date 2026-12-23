import { onDestroy } from "svelte";

// Whether the calling component is still there when a late answer arrives (a sheet the user closed without waiting).
export function mountedWatch(): () => boolean {
  let mounted = true;
  onDestroy(() => void (mounted = false));
  return () => mounted;
}
