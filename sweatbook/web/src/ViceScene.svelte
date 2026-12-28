<script lang="ts">
  // A faint sunset with two palms at the right of the start page's header in the Vice City theme. It fades out to the
  // left and to the bottom, so the title keeps the normal text color.
  const FRONDS = [-172, -140, -105, -70, -38, -6];
  const PALMS = [
    { x: 362, y: 112, size: 0.58, lean: -10 },
    { x: 408, y: 112, size: 0.9, lean: 10 },
  ];
</script>

<svg viewBox="0 0 480 110" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
  <defs>
    <linearGradient id="vice-sky" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0.3" stop-color="#e0408f" stop-opacity="0" />
      <stop offset="0.75" stop-color="#e0408f" stop-opacity="0.3" />
      <stop offset="1" stop-color="#ff9a5a" stop-opacity="0.35" />
    </linearGradient>
    <linearGradient id="vice-sun" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffc15e" />
      <stop offset="1" stop-color="#ff5f9e" />
    </linearGradient>
  </defs>
  <rect width="480" height="110" fill="url(#vice-sky)" />
  <circle cx="378" cy="82" r="34" fill="url(#vice-sun)" opacity="0.55" />
  {#each PALMS as p (p.x)}
    <g class="palm" transform="translate({p.x} {p.y}) scale({p.size})">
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
    mask-image: linear-gradient(#000 45%, transparent);
  }
  .palm {
    fill: color-mix(in srgb, var(--accent-ink) 40%, var(--bg));
  }
</style>
