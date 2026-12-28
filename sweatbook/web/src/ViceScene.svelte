<script lang="ts">
  // Sunset behind the header of the start page in the Vice City theme: sun, skyline, sea and palms, all drawn here.
  // The left side stays dark, so the white title is readable on it.
  const FRONDS = [-172, -140, -105, -70, -38, -6];
  const PALMS = [
    { x: 338, y: 168, size: 1, lean: -14 },
    { x: 436, y: 172, size: 1.25, lean: 12 },
  ];
</script>

<svg viewBox="0 0 480 170" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
  <defs>
    <linearGradient id="vice-sky" x1="0" y1="0" x2="1" y2="0.45">
      <stop offset="0" stop-color="#2a1055" />
      <stop offset="0.4" stop-color="#6a1f86" />
      <stop offset="0.72" stop-color="#e0408f" />
      <stop offset="1" stop-color="#ff9a5a" />
    </linearGradient>
    <linearGradient id="vice-sun" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffe27a" />
      <stop offset="1" stop-color="#ff5f9e" />
    </linearGradient>
    <linearGradient id="vice-sea" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#1c0b3d" />
      <stop offset="1" stop-color="#8a2a86" />
    </linearGradient>
  </defs>
  <rect width="480" height="170" fill="url(#vice-sky)" />
  <circle cx="388" cy="100" r="54" fill="url(#vice-sun)" />
  <path
    d="M0 142V126h22v-12h18v18h16v-26h14v20h24v-14h20v22h18v-32h6v-8h4v8h8v26h20v-16h22v22h20v-28h16v18h22v-12h16v20h24v-10h18v14h192v6z"
    fill="#2a1055"
    opacity="0.75"
  />
  <rect y="140" width="480" height="30" fill="url(#vice-sea)" />
  <path d="M344 147h88M356 154h64M368 161h40" stroke="#ffc97a" stroke-width="2" stroke-linecap="round" opacity="0.8" />
  {#each PALMS as p (p.x)}
    <g transform="translate({p.x} {p.y}) scale({p.size})" fill="#1a0833">
      <path d="M-4 4Q-2 -45 {p.lean - 1.5} -88L{p.lean + 1.5} -88Q4 -45 4 4Z" />
      {#each FRONDS as angle (angle)}
        <!-- Leaves on the left are mirrored, so that all of them hang down. -->
        <path d="M0 0Q18 -13 40 6Q19 -3 0 3Z" transform="translate({p.lean} -88) rotate({angle}) scale(1 {angle < -90 ? -1 : 1})" />
      {/each}
    </g>
  {/each}
</svg>

<style>
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
</style>
