<script lang="ts">
  import { Lock, LockOpen } from "@lucide/svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import HoverCard from "$lib/components/HoverCard.svelte";
  import { t } from "$lib/i18n";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { sshTunnels, tunnelName } from "$lib/stores/sshTunnels";
  import type { TlsStatus } from "$lib/types";

  // La ficha de una conexion del explorador: a donde apunta y, si esta
  // abierta, que servidor responde y como viajan los datos.
  let {
    profile,
    database,
    server,
    tls,
    anchor,
  }: { profile: ConnectionProfile; database: string | null; server: string | null; tls: TlsStatus | null; anchor: HTMLElement } = $props();

  const tunnel = $derived($sshTunnels.find((item) => item.id === profile.tunnelId));
  // El driver da protocolo y cifrado juntos: "TLSv1.3 · TLS_AES_256_GCM_SHA384".
  const cipher = $derived(tls?.detail?.split(" · ") ?? []);
</script>

<HoverCard {anchor}>
  <header>
    <DriverLogo driver={profile.driver} color={profile.color} size={18} tile />
    <div>
      <strong>{profile.name}</strong>
      {#if server}<span class="quiet">{server}</span>{/if}
    </div>
    {#if profile.environment}<EnvironmentBadge environment={profile.environment} />{/if}
  </header>
  <dl>
    <dt>{$t("connections.target.server")}</dt>
    <dd>{profile.host}:{profile.port}</dd>
    {#if tunnel}
      <dt>{$t("connections.form.tunnel")}</dt>
      <dd>{tunnelName(tunnel)}</dd>
    {/if}
    {#if database}
      <dt>{$t("connections.form.database")}</dt>
      <dd>{database}</dd>
    {/if}
    <dt>{$t("connections.form.username")}</dt>
    <dd>{profile.username}</dd>
    {#if tls}
      <dt>{$t("explorer.card.encryption")}</dt>
      <dd class="tls" class:open={tls.encrypted === false}>
        {#if tls.encrypted === false}
          <LockOpen size={12} aria-hidden="true" />{$t("explorer.tls.unencrypted")}
        {:else if tls.encrypted}
          <Lock size={12} aria-hidden="true" />{cipher[0] ?? "TLS"}
        {:else}
          {$t("explorer.card.unknown")}
        {/if}
      </dd>
      {#if cipher[1]}<dd class="cipher quiet">{cipher[1]}</dd>{/if}
    {/if}
  </dl>
  {#if tls?.encrypted === false}
    <p>{$t(tls.fellBack ? "explorer.unencrypted.fellBack" : "explorer.unencrypted.noTls")}</p>
  {/if}
</HoverCard>

<style>
  header {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }

  header div {
    display: grid;
    min-width: 0;
    margin-right: auto;
  }

  strong,
  header span,
  dd {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  strong {
    font-weight: 600;
  }

  .quiet,
  dt,
  p {
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: baseline;
    margin: 0;
    padding-top: var(--space-3);
    border-top: 1px solid var(--grid-line);
    column-gap: var(--space-4);
    line-height: 1.5rem;
  }

  dd {
    margin: 0;
    font-family: var(--font-mono);
    font-size: 0.75rem;
  }

  .tls {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }

  .tls.open {
    color: var(--warning);
  }

  .cipher {
    grid-column: 2;
    line-height: 1rem;
  }

  p {
    max-width: 17rem;
    margin: 0;
  }
</style>
