<script lang="ts">
  import { tick } from "svelte";
  import { Plus } from "@lucide/svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import { t } from "$lib/i18n";
  import { shortcuts } from "$lib/stores/shortcuts";
  import { tooltip } from "$lib/tooltip";

  // El + tras la ultima pestaña de abajo: un shell o el cliente de la base.
  let { onnew }: { onnew: (kind: "shell" | "database") => void } = $props();

  let button: HTMLButtonElement;
  let menu = $state<{ x: number; y: number } | null>(null);
  const keysOf = (id: string) => $shortcuts.find((item) => item.id === id)?.keys;

  async function toggle() {
    const box = button.getBoundingClientRect();
    // El pointerdown del menu abierto ya lo cerro.
    await tick();
    menu = { x: box.left, y: box.bottom + 4 };
  }
</script>

<button type="button" class="add" aria-haspopup="menu" aria-expanded={menu !== null} aria-label={$t("workspace.terminal.new")} use:tooltip={$t("workspace.terminal.new")} bind:this={button} onclick={toggle}>
  <Plus size={14} aria-hidden="true" />
</button>
{#if menu}
  <ContextMenu
    x={menu.x}
    y={menu.y}
    items={[
      { label: $t("workspace.terminal.title"), shortcut: keysOf("new-terminal-session"), action: () => onnew("shell") },
      { label: $t("workspace.terminal.database"), shortcut: keysOf("new-database-terminal"), action: () => onnew("database") },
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
