<script lang="ts">
  import { activeProfile } from "$lib/stores/connection";
  import { tick } from "svelte";
  import { Database, Plus } from "@lucide/svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import TerminalIcon from "$lib/components/icons/TerminalIcon.svelte";
  import { t } from "$lib/i18n";
  import type { SessionTask } from "$lib/agent/tasks";
  import { terminalShells } from "$lib/terminal";
  import { shortcuts } from "$lib/stores/shortcuts";
  import { tooltip } from "$lib/tooltip";

  // El + tras la ultima pestaña de abajo: un shell o el cliente de la base.
  let { onnew }: { onnew: (task: SessionTask) => void } = $props();

  let button: HTMLButtonElement;
  let menu = $state<{ x: number; y: number; shells: string[] } | null>(null);
  const keysOf = (id: string) => $shortcuts.find((item) => item.id === id)?.keys;

  async function toggle() {
    const box = button.getBoundingClientRect();
    const shells = await terminalShells();
    // El pointerdown del menu abierto ya lo cerro.
    await tick();
    menu = { x: box.left, y: box.bottom + 4, shells };
  }
</script>

<button type="button" class="add" aria-haspopup="menu" aria-expanded={menu !== null} aria-label={$t("workspace.terminal.new")} use:tooltip={{ label: $t("workspace.terminal.new"), shortcut: keysOf("new-terminal-session") }} bind:this={button} onclick={toggle}>
  <Plus size={14} aria-hidden="true" />
</button>
{#if menu}
  <ContextMenu
    x={menu.x}
    y={menu.y}
    items={[
      { label: $t("workspace.terminal.database"), icon: Database, disabled: !$activeProfile, shortcut: keysOf("new-database-terminal"), action: () => onnew({ kind: "database" }) },
      // El primero es el del usuario: el que abre el atajo.
      ...(menu.shells.length > 0 ? menu.shells : [undefined]).map((shell, index) => ({
        label: shell ?? $t("workspace.terminal.title"),
        icon: TerminalIcon,
        separatorBefore: index === 0,
        shortcut: index === 0 ? keysOf("new-terminal-session") : undefined,
        action: () => onnew(index === 0 ? { kind: "shell" } : { kind: "shell", shell }),
      })),
    ]}
    onclose={() => {
      menu = null;
      button?.focus();
    }}
  />
{/if}

<style>
  .add {
    display: grid;
    width: 1.75rem;
    height: 1.75rem;
    flex-shrink: 0;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .add:hover,
  .add[aria-expanded="true"] {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
    color: var(--text-primary);
  }

  .add:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
</style>
