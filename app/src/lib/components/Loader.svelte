<script lang="ts" module>
  // Puntos en circulo con una onda. 12 px en una pestaña que no se mira, 16 px
  // junto a una accion y 56 px al crear una superficie. Uno por operacion.
  type Point = { x: number; y: number; delay: number };
  const CYCLE = 1.8;

  function points(size: 12 | 16 | 56): Point[] {
    if (size === 12) return [-4.5, 0, 4.5].map((x, i) => ({ x, y: 0, delay: i * 0.2 - CYCLE }));
    const list: { x: number; y: number }[] = [];
    if (size === 16) {
      list.push({ x: 0, y: 0 });
      for (let i = 0; i < 6; i++) list.push({ x: 5.5 * Math.cos((i * Math.PI) / 3), y: 5.5 * Math.sin((i * Math.PI) / 3) });
    } else {
      // Una malla triangular recortada al circulo.
      for (let row = -4; row <= 4; row++) {
        for (let col = -8; col <= 8; col++) {
          const x = col * 4;
          const y = row * 8 * 0.866;
          if ((col + row) % 2 === 0 && Math.hypot(x, y) <= 27) list.push({ x, y });
        }
      }
    }
    const radius = size === 16 ? 5.5 : 27;
    return list.map(({ x, y }) => ({ x, y, delay: (Math.hypot(x, y) / radius) * 0.8 - CYCLE }));
  }

  const POINTS = { 12: points(12), 16: points(16), 56: points(56) };
  const DOT = { 12: 3, 16: 3.5, 56: 4 };
</script>

<script lang="ts">
  let { size = 16, label }: { size?: 12 | 16 | 56; label: string } = $props();
</script>

<span class="loader" style:--size={`${size}px`} style:--dot={`${DOT[size]}px`} role="status" aria-label={label}>
  {#each POINTS[size] as point, i (i)}
    <i style:left={`calc(50% + ${point.x.toFixed(1)}px)`} style:top={`calc(50% + ${point.y.toFixed(1)}px)`} style:animation-delay={`${point.delay.toFixed(2)}s`}></i>
  {/each}
</span>

<style>
  .loader {
    position: relative;
    display: inline-block;
    flex: none;
    width: var(--size);
    height: var(--size);
  }

  i {
    position: absolute;
    width: var(--dot);
    height: var(--dot);
    border-radius: 50%;
    background: var(--accent);
    transform: translate(-50%, -50%);
    animation: breathe 1.8s ease-in-out infinite;
  }

  @keyframes breathe {
    0%,
    100% {
      opacity: 0.4;
      transform: translate(-50%, -50%) scale(0.6);
    }
    45% {
      opacity: 1;
      transform: translate(-50%, -50%) scale(1.15);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    i {
      animation: none;
      opacity: 0.8;
    }
  }
</style>
