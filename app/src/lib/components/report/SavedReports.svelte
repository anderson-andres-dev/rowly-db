<script lang="ts">
  import { scrollFade } from "$lib/scrollFade";
  import { untrack } from "svelte";
  import { ChartBar, ChevronRight, Trash2, Workflow } from "@lucide/svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { t } from "$lib/i18n";
  import { openSaved, refreshSaved, savedReports, trashSaved, type SavedReport } from "$lib/report/saved";
  import { surfaces } from "$lib/report/reports";
  import { openForUse } from "$lib/stores/connection";
  import { notifyError } from "$lib/stores/notifications";
  import { queryConsoles } from "$lib/stores/queryConsoles";
  import { tooltip } from "$lib/tooltip";
  import { treeKeys } from "$lib/treeKeys";

  // Los reportes guardados de la conexion, bajo el explorador. Sin ninguno, no
  // ocupa sitio.
  let { connections, spaceId }: { connections: string[]; spaceId: string } = $props();
  const key = $derived(connections.join(" "));

  let collapsed = $state(false);
  let menu = $state<{ x: number; y: number; item: SavedReport } | null>(null);
  let pendingTrash = $state<SavedReport | null>(null);

  const items = $derived($savedReports.profileId === key ? $savedReports.items : []);
  const activeId = $derived($surfaces[$queryConsoles.activeByProfile[spaceId]]?.saved?.id ?? null);

  const refresh = () => void refreshSaved(key.split(" ")).catch(notifyError);
  $effect(() => {
    void key;
    untrack(refresh);
  });

  // El menu y el dialogo se cierran antes de actuar: el reporte se toma aqui,
  // no de su estado, que ya es null.
  const menuItems = (item: SavedReport): ContextMenuItem[] => [
    { label: $t("workspace.files.open"), action: () => open(item) },
    { label: $t("workspace.files.trash"), separatorBefore: true, action: () => void (pendingTrash = item) },
  ];

  function confirmTrash() {
    const item = pendingTrash;
    pendingTrash = null;
    if (item) void trashSaved(item).catch(notifyError);
  }

  const open = (item: SavedReport) => void openForUse(item.profile).then(() => openSaved(item)).catch(notifyError);
</script>

<!-- Otra ventana pudo guardar o quitar alguno. -->
<svelte:window onfocus={refresh} />

{#if items.length > 0}
  <section class="file-tree saved" aria-label={$t("report.savedList")}>
    <header class="files-header">
      <button type="button" class="files-title" aria-expanded={!collapsed} onclick={() => (collapsed = !collapsed)}>
        <ChevronRight size={14} class={collapsed ? "chevron" : "chevron open"} aria-hidden="true" />
        <span class="label">{$t("report.savedList")}</span>
      </button>
    </header>
    {#if !collapsed}
      <nav class="files-scroll" use:scrollFade aria-label={$t("report.savedList")}>
        <ul class="tree" role="tree" use:treeKeys>
          {#each items as item (item.id)}
            <li role="treeitem" aria-selected={item.id === activeId}>
              <button
                type="button"
                class="row leaf"
                class:active={item.id === activeId}
                style:--depth={0}
                use:tooltip={{ label: item.title, focus: false }}
                onclick={() => open(item)}
                oncontextmenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  window.dispatchEvent(new Event("khipu:context-menu"));
                  menu = { x: event.clientX, y: event.clientY, item };
                }}
                onkeydown={(event) => {
                  if (event.key !== "Delete") return;
                  event.preventDefault();
                  pendingTrash = item;
                }}
              >
                {#if item.kind === "report"}
                  <ChartBar size={14} class="node-icon" aria-hidden="true" />
                {:else}
                  <Workflow size={14} class="node-icon" aria-hidden="true" />
                {/if}
                <span class="label">{item.title}</span>
              </button>
            </li>
          {/each}
        </ul>
      </nav>
    {/if}
  </section>
{/if}

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.item)} onclose={() => (menu = null)} />
{/if}

{#if pendingTrash}
  <ConfirmDialog
    tone="warning"
    icon={Trash2}
    title={$t("workspace.files.trashTitle", { name: pendingTrash.title })}
    message={$t("workspace.files.trashMessage")}
    confirmLabel={$t("workspace.files.trashConfirm")}
    onconfirm={confirmTrash}
    oncancel={() => (pendingTrash = null)}
  />
{/if}

<style>
  .saved {
    height: auto;
    max-height: 35%;
    flex-shrink: 0;
  }
</style>
