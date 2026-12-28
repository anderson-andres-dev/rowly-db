<script lang="ts">
  import { ICON_STROKE_STRONG } from "$lib/iconStroke";
  import { tooltip } from "$lib/tooltip";
  import { ENVIRONMENT_ICONS } from "$lib/connections/environmentIcons";
  import { t } from "$lib/i18n";
  import type { ConnectionEnvironment } from "$lib/stores/connectionProfiles";

  // Entorno de una conexion (topbar, tarjetas, confirmaciones): un icono con
  // su nombre en el tooltip. Solo Produccion llama la atencion; el resto queda
  // apagado para que la marca de produccion siga significando algo.
  let { environment }: { environment: ConnectionEnvironment } = $props();

  const Icon = $derived(ENVIRONMENT_ICONS[environment]);
</script>

<span
  class="environment-icon {environment}"
  use:tooltip={$t(`connections.environment.${environment}`)}
  aria-label={$t(`connections.environment.${environment}`)}
  role="img"
>
  <Icon size={12} strokeWidth={ICON_STROKE_STRONG} aria-hidden="true" />
</span>

<style>
  .environment-icon {
    --tone: var(--text-secondary);
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    background: color-mix(in srgb, var(--tone) 12%, transparent);
    color: var(--tone);
  }

  .environment-icon.production {
    --tone: var(--danger);
    background: color-mix(in srgb, var(--tone) 18%, transparent);
  }
</style>
