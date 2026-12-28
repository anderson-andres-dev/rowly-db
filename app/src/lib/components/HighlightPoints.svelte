<script lang="ts">
  import type { Component } from "svelte";
  import { Check, Database, Eye, FileCode2, History, Keyboard, Palette, Pencil, Rocket, Search, ShieldCheck, Sparkles, Table2, Undo2, Wand2, Zap } from "@lucide/svelte";
  import { locale } from "$lib/i18n";
  import { localizedText, type ReleaseHighlight } from "$lib/stores/updates";

  // Lo nuevo de una version, punto por punto: en el aviso al abrir y en Ajustes.
  let { items }: { items: ReleaseHighlight["items"] } = $props();

  // Los iconos que puede pedir una novedad; uno desconocido usa el de
  // novedad. La lista esta en CONTRIBUTING (novedad de la version).
  const ICONS: Record<string, Component<{ size?: number; "aria-hidden"?: "true" }>> = {
    sparkles: Sparkles,
    database: Database,
    table: Table2,
    pencil: Pencil,
    eye: Eye,
    "shield-check": ShieldCheck,
    zap: Zap,
    keyboard: Keyboard,
    search: Search,
    history: History,
    "file-code": FileCode2,
    palette: Palette,
    undo: Undo2,
    check: Check,
    rocket: Rocket,
    wand: Wand2,
  };
</script>

<ul>
  {#each items as item, index (index)}
    {@const Icon = ICONS[item.icon ?? ""] ?? Sparkles}
    <li>
      <span class="point-icon"><Icon size={16} aria-hidden="true" /></span>
      <span class="point-text">
        <strong>{localizedText(item.title, $locale)}</strong>
        {#if item.text}<span>{localizedText(item.text, $locale)}</span>{/if}
      </span>
    </li>
  {/each}
</ul>

<style>
  ul {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    gap: var(--space-3);
  }

  .point-icon {
    display: inline-flex;
    flex-shrink: 0;
    padding-top: 1px;
    color: var(--accent);
  }

  .point-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 0.8125rem;
    line-height: 1.45;
  }

  .point-text strong {
    font-weight: 600;
  }

  .point-text span {
    color: var(--text-secondary);
  }
</style>
