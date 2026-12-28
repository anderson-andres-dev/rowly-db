<script lang="ts">
  import { ChevronDown, Plus } from "@lucide/svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import { backendText } from "$lib/backend";
  import { openSpaceWindow } from "$lib/connectionWindow";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { t } from "$lib/i18n";
  import { connectionProfiles } from "$lib/stores/connectionProfiles";
  import { notifyError } from "$lib/stores/notifications";
  import { queryConsoles } from "$lib/stores/queryConsoles";
  import { loadSpaces, recentSpaces, spaceName, spaces, windowSpace } from "$lib/stores/spaces";
  import { sqlFolders } from "$lib/stores/sqlFolders";
  import { tooltip } from "$lib/tooltip";
  import { registerCommand, runCommand } from "$lib/workspace/commands";

  // El nombre del espacio en la barra, y los demas: elegir uno lo abre en su
  // ventana, sin cerrar nada de esta.
  const current = $derived($spaces.find((space) => space.id === $windowSpace));
  const name = $derived(
    current
      ? spaceName(current, $connectionProfiles)
      : ($connectionProfiles.find((profile) => profile.id === $windowSpace)?.name ?? ""),
  );

  let button = $state<HTMLButtonElement>();
  let menu = $state<{ x: number; y: number } | null>(null);

  async function open() {
    if (!button) return;
    await loadSpaces({ consoles: $queryConsoles.consoles, folders: $sqlFolders.folderByProfile }).catch((error) =>
      notifyError(backendText(error)),
    );
    window.dispatchEvent(new Event("khipu:context-menu"));
    const box = button.getBoundingClientRect();
    menu = { x: box.left, y: box.bottom + 4 };
  }

  function close() {
    menu = null;
    button?.focus({ preventScroll: true });
  }

  const items = $derived.by((): ContextMenuItem[] => [
    ...recentSpaces($spaces, $connectionProfiles).map((space) => ({
      label: spaceName(space, $connectionProfiles),
      checked: space.id === $windowSpace,
      action: () => {
        if (space.id === $windowSpace) return;
        void openSpaceWindow({ id: space.id, name: spaceName(space, $connectionProfiles) }).catch((error) =>
          notifyError(String(error)),
        );
      },
    })),
    { label: `${$t("connections.spaces.new")}…`, icon: Plus, separatorBefore: true, action: () => void runCommand("new-space", null) },
  ]);

  $effect(() => registerCommand("open-recent", "global", () => void open()));
</script>

<button
  bind:this={button}
  type="button"
  class="space-switcher"
  aria-haspopup="menu"
  aria-expanded={menu !== null}
  use:tooltip={$t("connections.spaces.switch")}
  onclick={(event) => {
    event.stopPropagation();
    if (menu) close();
    else void open();
  }}
>
  <span class="space-name">{name}</span>
  <ChevronDown size={12} aria-hidden="true" />
</button>

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} label={$t("connections.spaces.switch")} {items} onclose={close} />
{/if}

<style>
  .space-switcher {
    display: inline-flex;
    min-width: 0;
    max-width: 14rem;
    height: 1.75rem;
    align-items: center;
    gap: var(--space-1);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color var(--duration-fast) ease;
  }

  .space-switcher:hover,
  .space-switcher[aria-expanded="true"] {
    background: var(--surface-hover);
  }

  .space-switcher:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .space-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
