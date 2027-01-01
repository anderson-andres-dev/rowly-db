<script lang="ts">
  import { ChevronDown, Plus } from "@lucide/svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { ENVIRONMENT_ICONS } from "$lib/connections/environmentIcons";
  import { t } from "$lib/i18n";
  import { spaceConnections } from "$lib/stores/connection";
  import { addMenu } from "$lib/stores/connectionFlow";
  import { connectionProfiles } from "$lib/stores/connectionProfiles";
  import { notifyError } from "$lib/stores/notifications";
  import { targetOf, type QueryConsole } from "$lib/stores/queryConsoles";
  import { shortcuts } from "$lib/stores/shortcuts";
  import { tooltip } from "$lib/tooltip";
  import { registerCommand } from "$lib/workspace/commands";
  import { changeTarget } from "$lib/workspace/consoleTarget";

  // Desde aqui la lista se filtra escribiendo.
  const SEARCHABLE = 8;

  // Contra que conexion corre la consola, al pie de su editor. Con una
  // sola que no es de produccion no se muestra; el atajo abre igual la lista.
  let { console: item, active }: { console: QueryConsole; active: boolean } = $props();

  const target = $derived(targetOf(item));
  const profile = $derived($connectionProfiles.find((candidate) => candidate.id === target));
  const production = $derived(profile?.environment === "production");
  const EnvironmentIcon = $derived(profile?.environment ? ENVIRONMENT_ICONS[profile.environment] : null);
  const environment = $derived(profile?.environment ? $t(`connections.environment.${profile.environment}`) : undefined);
  // Se conecta al ejecutar; hasta entonces, que se sepa.
  const offline = $derived(!$spaceConnections.find((item) => item.profileId === target)?.explorer);
  const inSpace = $derived($spaceConnections.some(({ profileId }) => profileId === target));
  const visible = $derived($spaceConnections.length > 1 || production || !inSpace);
  const keys = $derived($shortcuts.find((shortcut) => shortcut.id === "switch-connection")?.keys ?? "");

  let anchor = $state<HTMLElement>();
  let menu = $state<{ x: number; y: number } | null>(null);

  // A quien devolver el foco: con el atajo, el boton puede no estar a la vista.
  let opener: HTMLElement | null = null;

  function open() {
    if (!anchor) return;
    opener = document.activeElement as HTMLElement | null;
    window.dispatchEvent(new Event("khipu:context-menu"));
    const box = anchor.getBoundingClientRect();
    menu = { x: box.right, y: box.top - 4 };
  }

  function close() {
    menu = null;
    // Con el atajo se vuelve a donde se escribia; con el raton, al boton.
    const back = opener?.isConnected && opener !== document.body ? opener : anchor?.querySelector("button");
    back?.focus({ preventScroll: true });
  }

  async function choose(next: string) {
    if (next === target) return;
    const blocked = await changeTarget(item.id, next);
    if (blocked) notifyError($t(`connections.target.${blocked}`));
  }

  function add() {
    if (!anchor) return;
    const box = anchor.getBoundingClientRect();
    addMenu.set({ x: box.right, y: box.top - 4, above: true, console: item.id });
  }

  const items = $derived.by((): ContextMenuItem[] => [
    ...$spaceConnections.flatMap(({ profileId }) => {
      const option = $connectionProfiles.find((candidate) => candidate.id === profileId);
      if (!option) return [];
      return [
        {
          label: option.name,
          engine: { driver: option.driver, color: option.color },
          environment: option.environment === "production" ? option.environment : undefined,
          checked: profileId === target,
          action: () => void choose(profileId),
        },
      ];
    }),
    { label: `${$t("explorer.connection.add")}…`, icon: Plus, separatorBefore: $spaceConnections.length > 0, action: add },
  ]);

  $effect(() => {
    if (!active) return;
    return registerCommand("switch-connection", "global", () => {
      if (document.querySelector("dialog[open]")) return false;
      open();
    });
  });
</script>

<span class="target-anchor" bind:this={anchor}>
  {#if visible}
    <button
      type="button"
      class="target-select"
      aria-haspopup="menu"
      aria-expanded={menu !== null}
      use:tooltip={{ label: $t("connections.target.label"), shortcut: keys, note: environment }}
      onclick={(event) => {
        event.stopPropagation();
        if (menu) close();
        else open();
      }}
    >
      {#if profile}
        <DriverLogo driver={profile.driver} color={profile.color} size={10} tile />
        <span class="target-name">{profile.name}</span>
        {#if EnvironmentIcon}<span class="environment" class:production role="img" aria-label={environment}><EnvironmentIcon size={12} aria-hidden="true" /></span>{/if}
        {#if offline}<span>{$t("connections.target.offline")}</span>{/if}
      {:else}
        <span class="target-name">{$t("connections.target.none")}</span>
      {/if}
      <ChevronDown size={10} aria-hidden="true" />
    </button>
  {/if}
</span>

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} align="end" above label={$t("connections.target.label")} search={$spaceConnections.length > SEARCHABLE ? $t("connections.search.connection") : undefined} {items} onclose={close} />
{/if}

<style>
  .target-anchor {
    display: inline-flex;
    min-width: 1px;
  }

  .target-select {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 16rem;
    height: 1.375rem;
    margin-right: var(--space-1);
    padding: 0 6px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.6875rem;
    cursor: pointer;
    transition: background-color var(--duration-fast) ease;
  }

  .target-select:hover,
  .target-select[aria-expanded="true"] {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .environment {
    display: inline-flex;
    flex-shrink: 0;
  }

  .environment.production {
    color: var(--danger);
  }

  .target-select:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .target-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
