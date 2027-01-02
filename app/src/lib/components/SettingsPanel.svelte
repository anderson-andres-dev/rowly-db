<script lang="ts">
  import { scrollFade } from "$lib/scrollFade";
  import { tick } from "svelte";
  import { tooltip } from "$lib/tooltip";
  import { glide } from "$lib/motion";
  import { Bot, Check, Code2, Keyboard, Monitor, Moon, Palette, RefreshCw, RotateCcw, Search, SlidersHorizontal, Sun, X } from "@lucide/svelte";
  import UpdatesSection from "$lib/components/UpdatesSection.svelte";
  import { notifyError } from "$lib/stores/notifications";
  import { agentPermissions, setAgentPermission, type AgentPermission } from "$lib/agent/bridge";
  import Select from "$lib/components/Select.svelte";
  import NumberStepper from "$lib/components/NumberStepper.svelte";
  import Segmented from "$lib/components/Segmented.svelte";
  import FormatPreview from "$lib/components/FormatPreview.svelte";
  import GridPreview from "$lib/components/GridPreview.svelte";
  import { newerRelease } from "$lib/stores/updates";
  import { LOCALE_NAMES, LOCALES, localePreference, numberFormat, t, type LocalePreference, type MessageKey } from "$lib/i18n";
  import { THEME_FAMILIES, palettes, themeVariant, type ThemeFamily } from "$lib/theming/palettes";
  import { requestedScheme, themeChoice, type SchemePreference } from "$lib/theming/theme";
  import { commandsCollide, type CommandGroup } from "$lib/workspace/commands";
  import { formatShortcutEvent, resetAllShortcuts, resetShortcutKeys, setShortcutKeys, shortcutKeyParts, shortcutUses, shortcuts } from "$lib/stores/shortcuts";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import {
    DEFAULT_FORMATTER_LINE_WIDTH,
    MAX_FORMATTER_LINE_WIDTH,
    MIN_FORMATTER_LINE_WIDTH,
    editorSettings,
    setAutoUppercaseKeywords,
    setFormatterAlignColumns,
    setFormatterLineWidth,
    setIndentSize,
    setIndentStyle,
    setTabNavigatesCompletion,
  } from "$lib/stores/editorSettings";
  import type { IndentStyle } from "$lib/sqlIndentationConfig";
  import { COPY_FORMATS, type CopyFormat } from "$lib/results/gridClipboard";
  import { copySettings } from "$lib/stores/copyFormat";
  import { PAGE_SIZE_OPTIONS, defaultPageSize } from "$lib/stores/resultPaging";
  import { GRID_ROW_STYLES, gridSettings, setGridRowStyle } from "$lib/stores/gridSettings";
  import { closeSettings, settingsPanel, showSettingsSection, type SettingsSection } from "$lib/stores/settingsPanel";

  // Ajustes: la lista de secciones a la izquierda y, a la derecha,
  // los paneles de la elegida, sobre el mismo marco que el area de trabajo
  // (styles/controls.css). Cada seccion cabe entera en la ventana minima: su
  // panel principal toma el alto que sobra.
  // La seccion y la fila señalada son del store: tambien las pide el agente.
  const activeSection = $derived($settingsPanel.section);

  const sections = [
    { id: "general", icon: SlidersHorizontal },
    { id: "appearance", icon: Palette },
    { id: "editor", icon: Code2 },
    { id: "agent", icon: Bot },
    { id: "shortcuts", icon: Keyboard },
    { id: "updates", icon: RefreshCw },
  ] as const satisfies { id: SettingsSection; icon: typeof Palette }[];

  // Los permisos son de Rust: se leen al entrar en su seccion.
  let permissions = $state<Record<AgentPermission, boolean> | null>(null);
  $effect(() => {
    if (activeSection === "agent") agentPermissions().then((found) => (permissions = found), notifyError);
  });

  async function permit(permission: AgentPermission, allowed: boolean) {
    await setAgentPermission(permission, allowed).catch(notifyError);
    permissions = await agentPermissions();
  }

  let scrollEl: HTMLElement | undefined = $state();

  // Otra seccion empieza desde arriba.
  $effect(() => {
    void activeSection;
    if (scrollEl) scrollEl.scrollTop = 0;
  });

  let dialogEl: HTMLDialogElement | undefined = $state();
  let navEl: HTMLElement | undefined = $state();

  // Al abrir, el foco visible queda en la seccion actual.
  $effect(() => {
    if (dialogEl && !dialogEl.open) {
      dialogEl.showModal();
      navEl?.querySelector<HTMLButtonElement>(`[data-section="${activeSection}"]`)?.focus();
    }
  });

  // Cuanto queda marcada la fila a la que se llevo al usuario.
  const TARGET_MS = 1600;

  // Declarado despues del que abre el modal: su foco gana al de la seccion.
  $effect(() => {
    const target = $settingsPanel.target;
    if (!target) return;
    let row: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stale = false;
    void tick().then(() => {
      if (stale) return;
      row = scrollEl?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(target.setting)}"]`) ?? null;
      if (!row) return;
      // Sin desplazamiento animado: nada que reducir.
      row.scrollIntoView({ block: "center" });
      row.classList.add("targeted");
      const control = ['[role="radio"][aria-checked="true"]', "input", '[role="switch"]', "button"]
        .map((selector) => row!.querySelector<HTMLElement>(selector))
        .find((found) => found !== null);
      // El tema es su propia fila: el control es ella.
      (control ?? row).focus({ preventScroll: true });
      timer = setTimeout(() => row?.classList.remove("targeted"), TARGET_MS);
    });
    return () => {
      stale = true;
      if (timer) clearTimeout(timer);
      row?.classList.remove("targeted");
    };
  });

  function handleBackdropClick(event: MouseEvent) {
    if (event.target === dialogEl) dialogEl?.close();
  }

  // Las flechas recorren la lista de secciones.
  function handleNavKeydown(event: KeyboardEvent) {
    if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(event.key)) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return;
    const target = event.target as HTMLElement;
    if (target !== dialogEl && !target.classList.contains("nav-item")) return;
    event.preventDefault();
    const index = sections.findIndex((section) => section.id === activeSection);
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const next = sections[(index + (forward ? 1 : -1) + sections.length) % sections.length];
    showSettingsSection(next.id);
    navEl?.querySelector<HTMLButtonElement>(`[data-section="${next.id}"]`)?.focus();
  }

  // --- Apariencia -------------------------------------------------------
  const schemeOptions = [
    { value: "system", icon: Monitor },
    { value: "light", icon: Sun },
    { value: "dark", icon: Moon },
  ] as const satisfies { value: SchemePreference; icon: typeof Monitor }[];

  // Con un tema solo oscuro y el modo en Claro, se avisa por que la app no
  // se aclara.
  const darkOnlyNotice = $derived(
    $requestedScheme === "light" && !palettes[$themeChoice.family].light
      ? (THEME_FAMILIES.find((family) => family.id === $themeChoice.family)?.label ?? "")
      : null,
  );

  function setScheme(scheme: SchemePreference) {
    themeChoice.update((choice) => ({ ...choice, scheme }));
  }

  function setFamily(family: ThemeFamily) {
    themeChoice.update((choice) => ({ ...choice, family }));
  }

  // Con la cantidad propia que se haya escrito en el paginador.
  const pageSizeOptions = $derived(
    [...new Set<number>([...PAGE_SIZE_OPTIONS, $defaultPageSize])]
      .sort((a, b) => a - b)
      .map((size) => ({ value: String(size), label: $numberFormat.format(size) })),
  );
  const copyOptions = COPY_FORMATS.map((format) => ({ value: format.id, label: format.label }));

  const languageOptions = LOCALES.map((option) => ({ value: option, label: LOCALE_NAMES[option], lang: option }));
  const indentStyleOptions = $derived<{ value: IndentStyle; label: string }[]>([
    { value: "spaces", label: $t("settings.editor.indent.spaces") },
    { value: "tabs", label: $t("settings.editor.indent.tabs") },
  ]);
  const indentSizeOptions = ([2, 4, 8] as const).map((size) => ({ value: size, label: String(size) }));

  // --- Atajos -------------------------------------------------------------
  // Agrupados como en el registro de comandos (lib/workspace/commands.ts). Dos
  // atajos iguales chocan si actuan en la misma zona o uno es global:
  // Ejecutar (editor) y Aplicar cambios (resultado) comparten Ctrl+Enter a
  // proposito.
  const SHORTCUT_GROUPS: CommandGroup[] = ["general", "editor", "results"];

  // El nombre basta; solo lleva una segunda linea el atajo que la necesita
  // para no confundirse.
  const SHORTCUT_HINTS: Record<string, MessageKey> = {
    "execute-query": "settings.shortcuts.hint.execute",
    "submit-result-changes": "settings.shortcuts.hint.submit",
  };

  let shortcutQuery = $state("");
  // El grupo a la vista; al buscar se miran todos.
  let shortcutGroup = $state<CommandGroup>("general");
  let recordingId = $state<string | null>(null);
  let confirmingReset = $state(false);
  const anyCustomShortcut = $derived($shortcuts.some((shortcut) => shortcut.isCustom));

  function shortcutText(id: string, field: "label"): string {
    return $t(`shortcuts.${id}.${field}` as MessageKey);
  }

  const shortcutGroups = $derived.by(() => {
    const query = shortcutQuery.trim().toLowerCase();
    return SHORTCUT_GROUPS.filter((group) => query !== "" || group === shortcutGroup).map((group) => {
      const items = $shortcuts.filter((shortcut) => shortcut.group === group);
      return {
        id: group,
        items: items
          .filter(
            (shortcut) =>
              query === "" ||
              shortcutText(shortcut.id, "label").toLowerCase().includes(query) ||
              shortcut.keys.toLowerCase().includes(query),
          )
          .map((shortcut) => ({
            ...shortcut,
            conflict: $shortcuts.find(
              (other) =>
                other.id !== shortcut.id && shortcutUses(other, shortcut.keys) && commandsCollide(other.zone, shortcut.zone),
            ),
          })),
      };
    }).filter((group) => group.items.length > 0);
  });

  function focusOnMount(node: HTMLElement) {
    node.focus();
  }

  function handleRecordKeydown(event: KeyboardEvent, id: string) {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      recordingId = null;
      return;
    }
    const keys = formatShortcutEvent(event);
    if (!keys) return; // solo se solto un modificador, seguir esperando
    setShortcutKeys(id, keys);
    recordingId = null;
  }
</script>

{#snippet keys(value: string)}
  <span class="ui-keys">
    {#each shortcutKeyParts(value) as key, index (index)}<kbd>{key}</kbd>{/each}
  </span>
{/snippet}

{#snippet toggle(label: string, checked: boolean, onchange: (value: boolean) => void, disabled = false)}
  <button class="ui-switch" type="button" role="switch" {disabled} aria-checked={checked} aria-label={label} onclick={() => onchange(!checked)}>
    <span></span>
  </button>
{/snippet}

<dialog
  bind:this={dialogEl}
  class="ui-frame"
  tabindex="-1"
  aria-labelledby="settings-title"
  data-settings
  onclose={closeSettings}
  onclick={handleBackdropClick}
  onkeydown={handleNavKeydown}
>
  <section class="settings">
    <header class="settings-head">
      <h1 id="settings-title">{$t("settings.title")}</h1>
      <button class="ui-icon-button" type="button" aria-label={$t("common.close")} onclick={() => dialogEl?.close()}>
        <X size={16} aria-hidden="true" />
      </button>
    </header>

    <aside class="ui-panel settings-nav">
      <nav bind:this={navEl} use:glide={".active"} aria-label={$t("settings.sections")}>
        {#each sections as section (section.id)}
          {@const Icon = section.icon}
          <button
            class="nav-item"
            class:active={activeSection === section.id}
            type="button"
            data-section={section.id}
            aria-current={activeSection === section.id ? "page" : undefined}
            tabindex={activeSection === section.id ? 0 : -1}
            onclick={() => showSettingsSection(section.id)}
          >
            <Icon size={16} aria-hidden="true" />
            {$t(`settings.nav.${section.id}`)}
            {#if section.id === "updates" && $newerRelease}
              <span class="nav-dot" use:tooltip={$t("settings.nav.updatesAvailable")}>
                <span class="visually-hidden">{$t("settings.nav.updatesAvailable")}</span>
              </span>
            {/if}
          </button>
        {/each}
      </nav>
    </aside>

    <div class="settings-content" bind:this={scrollEl}>
      {#if activeSection === "general"}
            <div class="set-group">
              <div class="set-row" data-setting="language">
                <span class="set-label">{$t("settings.appearance.language")}</span>
                <Select
                  quiet
                  value={$localePreference}
                  options={languageOptions}
                  label={$t("settings.appearance.language")}
                  onchange={(value) => localePreference.set(value as LocalePreference)}
                />
              </div>
            </div>
        <div class="set-group">
          <h2 class="set-caption">{$t("settings.shortcuts.group.results")}</h2>
              <div class="set-row" data-setting="grid-rows">
                <span class="set-label">{$t("settings.appearance.rows")}</span>
                <Segmented
                  value={$gridSettings.rowStyle}
                  options={GRID_ROW_STYLES.map((style) => ({ value: style, label: $t(`settings.appearance.rows.${style}`) }))}
                  label={$t("settings.appearance.rows")}
                  onchange={setGridRowStyle}
                />
              </div>
          <div class="set-row" data-setting="default-page-size">
            <span class="set-label">{$t("settings.results.pageSize")}</span>
            <Select
              quiet
              value={String($defaultPageSize)}
              options={pageSizeOptions}
              label={$t("settings.results.pageSize")}
              onchange={(value) => defaultPageSize.set(Number(value))}
            />
          </div>
          <div class="set-row">
            <span class="set-label">{$t("settings.results.copy")}</span>
            <Select
              quiet
              value={$copySettings.format}
              options={copyOptions}
              label={$t("settings.results.copy")}
              onchange={(value) => copySettings.update((settings) => ({ ...settings, format: value as CopyFormat }))}
            />
          </div>
          <!-- Solo TSV y CSV pueden ir sin nombres; los demas ya los llevan. -->
          <div class="set-row">
            <span class="set-label">{$t("settings.results.headers")}</span>
            {@render toggle($t("settings.results.headers"), $copySettings.headers, (headers) => copySettings.update((settings) => ({ ...settings, headers })), !["tsv", "csv"].includes($copySettings.format))}
          </div>
        </div>
        <div class="fill"><GridPreview /></div>
      {:else if activeSection === "appearance"}
        <div class="set-group">
          <div class="set-row" data-setting="color-scheme">
            <div class="set-text">
              <span class="set-label">{$t("settings.appearance.scheme")}</span>
              {#if darkOnlyNotice}
                <span class="set-desc">{$t("settings.appearance.darkOnlyNotice", { theme: darkOnlyNotice })}</span>
              {/if}
            </div>
            <Segmented
              value={$themeChoice.scheme}
              options={schemeOptions.map((option) => ({ ...option, label: $t(`settings.scheme.${option.value}`) }))}
              label={$t("settings.appearance.scheme")}
              onchange={setScheme}
            />
          </div>
        </div>
        <!-- Una muestra lisa por tema, como una carta de colores: su fondo, su
             letra y tres colores de su sintaxis, en el modo que se pide. -->
        <div class="ui-panel fill themes" role="radiogroup" aria-label={$t("settings.appearance.palette")}>
          {#each THEME_FAMILIES as family (family.id)}
            {@const { shell, editor } = themeVariant(family.id, $requestedScheme)}
            {@const selected = $themeChoice.family === family.id}
            <button
              class="theme"
              class:selected
              data-setting={selected ? "theme" : undefined}
              type="button"
              role="radio"
              aria-checked={selected}
              style:background={editor.background}
              style:color={editor.foreground}
              style:border-color={shell.border}
              onclick={() => setFamily(family.id)}
            >
              <span class="dots" aria-hidden="true">
                {#each [editor.keyword, editor.string, editor.number] as color, index (index)}<i style:background={color}></i>{/each}
              </span>
              {#if selected}<span class="theme-check" style:color={shell.accent}><Check size={16} aria-hidden="true" /></span>{/if}
              <span class="theme-name">
                {family.label}
                {#if !palettes[family.id].light}
                  <span class="theme-mode" use:tooltip={$t("settings.appearance.darkOnly")}>
                    <Moon size={12} aria-hidden="true" />
                    <span class="visually-hidden">{$t("settings.appearance.darkOnly")}</span>
                  </span>
                {/if}
              </span>
            </button>
          {/each}
        </div>
      {:else if activeSection === "editor"}
        <div class="ui-panel fill"><FormatPreview /></div>
        <div class="set-group">
              <div class="set-row">
                <span class="set-label">{$t("settings.editor.indent")}</span>
                <div class="row-control">
                  <div data-setting="indent-style">
                    <Segmented
                      value={$editorSettings.indentStyle}
                      options={indentStyleOptions}
                      label={$t("settings.editor.indent.type")}
                      onchange={setIndentStyle}
                    />
                  </div>
                  <div data-setting="indent-size">
                    <Segmented
                      value={$editorSettings.indentSize}
                      options={indentSizeOptions}
                      label={$t("settings.editor.indent.size")}
                      onchange={setIndentSize}
                    />
                  </div>
                </div>
              </div>
              <div class="set-row" data-setting="format-line-width">
                <span class="set-label">{$t("settings.editor.lineWidth")}</span>
                <div class="row-control">
                  {#if $editorSettings.formatterLineWidth !== DEFAULT_FORMATTER_LINE_WIDTH}
                    <button
                      class="ui-icon-button"
                      type="button"
                      use:tooltip={$t("settings.editor.lineWidth.resetTitle", { width: DEFAULT_FORMATTER_LINE_WIDTH })}
                      onclick={() => setFormatterLineWidth(DEFAULT_FORMATTER_LINE_WIDTH)}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                    </button>
                  {/if}
                  <NumberStepper
                    id="formatter-line-width"
                    label={$t("settings.editor.lineWidth")}
                    value={$editorSettings.formatterLineWidth}
                    min={MIN_FORMATTER_LINE_WIDTH}
                    max={MAX_FORMATTER_LINE_WIDTH}
                    suffix={$t("settings.editor.characters")}
                    onchange={setFormatterLineWidth}
                  />
                </div>
              </div>
              <div class="set-row" data-setting="uppercase-keywords">
                <span class="set-label">{$t("settings.editor.uppercase")}</span>
                {@render toggle($t("settings.editor.uppercase"), $editorSettings.autoUppercaseKeywords, setAutoUppercaseKeywords)}
              </div>
              <div class="set-row" data-setting="align-columns">
                <span class="set-label">{$t("settings.editor.alignColumns")}</span>
                {@render toggle($t("settings.editor.alignColumns"), $editorSettings.formatterAlignColumns, setFormatterAlignColumns)}
              </div>
            </div>
        <div class="set-group">
          <h2 class="set-caption">{$t("settings.editor.completion")}</h2>
              <div class="set-row" data-setting="tab-completion">
                <span class="set-label">{$t("settings.editor.tabNavigation")}</span>
                {@render toggle($t("settings.editor.tabNavigation"), $editorSettings.tabNavigatesCompletion, setTabNavigatesCompletion)}
              </div>
            </div>
      {:else if activeSection === "agent"}
        <div class="set-group">
          {#each ["share", "change"] as const as permission (permission)}
            <div class="set-row">
              <div>
                <span class="set-label">{$t(`settings.agent.${permission}`)}</span>
                {#if permission === "change"}<span class="set-desc">{$t("settings.agent.changeNote")}</span>{/if}
              </div>
              {@render toggle($t(`settings.agent.${permission}`), permissions?.[permission] ?? false, (allowed) => void permit(permission, allowed), permissions === null)}
            </div>
          {/each}
        </div>
      {:else if activeSection === "shortcuts"}
        <div class="ui-panel fill shortcuts">
          <div class="shortcut-tools">
            <Segmented
              value={shortcutQuery.trim() === "" ? shortcutGroup : ("" as CommandGroup)}
              options={SHORTCUT_GROUPS.map((group) => ({ value: group, label: $t(`settings.shortcuts.group.${group}`) }))}
              label={$t("settings.nav.shortcuts")}
              onchange={(group) => {
                shortcutGroup = group;
                shortcutQuery = "";
              }}
            />
            <label class="ui-field">
              <Search size={14} aria-hidden="true" />
              <input type="search" bind:value={shortcutQuery} placeholder={$t("settings.shortcuts.search")} />
            </label>
            {#if anyCustomShortcut}
              <button
                class="ui-icon-button"
                type="button"
                aria-label={$t("settings.shortcuts.resetAll")}
                use:tooltip={$t("settings.shortcuts.resetAll")}
                onclick={() => (confirmingReset = true)}
              >
                <RotateCcw size={14} aria-hidden="true" />
              </button>
            {/if}
          </div>

          <div class="shortcut-scroll" use:scrollFade>
            {#if shortcutGroups.length === 0}
              <p class="empty">{$t("settings.shortcuts.noResults", { query: shortcutQuery.trim() })}</p>
            {/if}
            {#each shortcutGroups as group (group.id)}
              {#if shortcutQuery.trim() !== ""}
                <h2 class="set-caption">{$t(`settings.shortcuts.group.${group.id}`)}</h2>
              {/if}
              <div class="shortcut-grid" style:--rows={Math.ceil(group.items.length / 2)}>
                {#each group.items as shortcut (shortcut.id)}
                  <div class="shortcut-row">
                    <div class="set-text">
                      <span class="set-label" use:tooltip={{ label: shortcutText(shortcut.id, "label"), whenCut: true }}>{shortcutText(shortcut.id, "label")}</span>
                      {#if shortcut.conflict}
                        <span class="set-desc conflict">
                          {$t("settings.shortcuts.conflict", { name: shortcutText(shortcut.conflict.id, "label") })}
                        </span>
                      {:else if SHORTCUT_HINTS[shortcut.id]}
                        <span class="set-desc">{$t(SHORTCUT_HINTS[shortcut.id])}</span>
                      {/if}
                    </div>
                    <div class="row-control">
                      {#if shortcut.isCustom && recordingId !== shortcut.id}
                        <button
                          class="ui-icon-button"
                          type="button"
                          aria-label={$t("settings.shortcuts.resetLabel", { name: shortcutText(shortcut.id, "label") })}
                          use:tooltip={$t("settings.shortcuts.resetTitle")}
                          onclick={() => resetShortcutKeys(shortcut.id)}
                        >
                          <RotateCcw size={14} aria-hidden="true" />
                        </button>
                      {/if}
                      {#if recordingId === shortcut.id}
                        <button
                          class="key-button recording"
                          type="button"
                          use:focusOnMount
                          onkeydown={(event) => handleRecordKeydown(event, shortcut.id)}
                          onblur={() => (recordingId = null)}
                        >
                          {$t("settings.shortcuts.recording")}
                        </button>
                      {:else}
                        <button
                          class="key-button"
                          class:conflict={!!shortcut.conflict}
                          type="button"
                          aria-label={$t("settings.shortcuts.changeLabel", { name: shortcutText(shortcut.id, "label") })}
                          use:tooltip={$t("settings.shortcuts.changeTitle")}
                          onclick={() => (recordingId = shortcut.id)}
                        >
                          {@render keys(shortcut.keys)}
                        </button>
                      {/if}
                    </div>
                  </div>
                {/each}
              </div>
            {/each}
          </div>
        </div>
      {:else}
        <UpdatesSection />
      {/if}
    </div>
  </section>
</dialog>

{#if confirmingReset}
  <ConfirmDialog
    tone="warning"
    icon={RotateCcw}
    title={$t("settings.shortcuts.resetAllTitle")}
    message={$t("settings.shortcuts.resetAllMessage")}
    confirmLabel={$t("settings.shortcuts.resetAllAction")}
    onconfirm={() => {
      confirmingReset = false;
      resetAllShortcuts();
    }}
    oncancel={() => (confirmingReset = false)}
  />
{/if}

<style>
  /* La fila a la que llevo el agente. La transicion es cero con movimiento
     reducido (tokens.css). */
  :global(.set-row) {
    transition: background-color var(--duration-fast) ease-out;
  }

  :global(.settings .targeted) {
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  dialog {
    outline: none;
    width: min(60rem, calc(100vw - 3rem));
    height: min(40rem, calc(100vh - 3rem));
    max-width: none;
    max-height: none;
    padding: 0 var(--frame-gap) var(--frame-gap);
    box-sizing: border-box;
    overflow: hidden;
    /* La luz de la barra de la ventana, en el color de la app. */
    background: linear-gradient(to bottom right, color-mix(in srgb, var(--accent) 9%, var(--frame)), var(--frame) 80%);
  }

  .settings {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-columns: 11rem minmax(0, 1fr);
    gap: 0 var(--frame-gap);
    height: 100%;
    min-height: 0;
  }

  /* Va sobre el marco, como la barra de la ventana. */
  .settings-head {
    display: flex;
    height: var(--card-header);
    grid-column: 1 / -1;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--space-1) 0 var(--space-3);
  }

  h1 {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 600;
  }

  /* --- Lista de secciones ------------------------------------------------ */

  .settings-nav {
    overflow-y: auto;
    padding: var(--space-2);
  }

  nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }


  /* Mismo resaltado que las pestañas: relleno tenue en la activa. */
  .nav-item {
    position: relative;
    isolation: isolate;
    display: flex;
    width: 100%;
    align-items: center;
    gap: var(--space-2);
    height: 2rem;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
    transition:
      background-color var(--duration-fast),
      color var(--duration-fast);
  }

  .nav-item:hover {
    background: color-mix(in srgb, var(--text-primary) 5%, transparent);
    color: var(--text-primary);
  }

  .nav-item::before {
    position: absolute;
    z-index: -1;
    inset: 0;
    border-radius: inherit;
    content: "";
  }

  .nav-item.active {
    color: var(--text-primary);
  }

  .nav-item.active::before {
    background: color-mix(in srgb, var(--text-primary) 9%, transparent);
  }

  .nav-item.active :global(svg) {
    color: var(--accent);
  }

  .nav-item:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .nav-dot {
    width: 0.4rem;
    height: 0.4rem;
    margin-left: auto;
    border-radius: 50%;
    background: var(--accent);
  }

  /* --- Contenido --------------------------------------------------------- */

  /* Los paneles de la seccion, apilados. Se desplaza solo si la letra del
     sistema es tan grande que no caben. */
  .settings-content {
    display: flex;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
    gap: var(--frame-gap);
    overflow-y: auto;
    border-radius: var(--card-radius);
  }

  .settings-content > :global(*) {
    flex-shrink: 0;
    animation: panel-in var(--duration-move) var(--ease-out) backwards;
  }

  /* Los paneles de la seccion llegan uno tras otro. */
  .settings-content > :global(:nth-child(2)) {
    animation-delay: 35ms;
  }

  .settings-content > :global(:nth-child(n + 3)) {
    animation-delay: 70ms;
  }

  @keyframes panel-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .settings-content > :global(*) {
      animation: none;
    }
  }

  /* El principal toma el alto que sobra. */
  .fill {
    min-height: 9rem;
    flex: 1 0 0;
    overflow: hidden;
  }

  .row-control {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
  }

  .empty {
    margin: 0;
    padding: var(--space-3) var(--space-4);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  /* --- Atajos -------------------------------------------------------------- */

  .shortcuts {
    display: flex;
    flex-direction: column;
  }

  .shortcut-tools {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
  }

  .shortcut-tools .ui-field {
    width: 14rem;
    min-width: 0;
    margin-left: auto;
  }

  .shortcut-scroll {
    min-height: 0;
    flex: 1;
    overflow-y: auto;
    padding-block: 3px var(--space-2);
  }

  /* Dos columnas que se leen de arriba abajo: el grupo mas largo entra. */
  .shortcut-grid {
    display: grid;
    grid-auto-flow: column;
    grid-template-rows: repeat(var(--rows), auto);
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .shortcut-row {
    display: flex;
    min-width: 0;
    min-height: 1.875rem;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 0 var(--space-3) 0 var(--space-4);
  }

  .shortcut-row .set-text {
    gap: 0;
  }

  .shortcut-row .set-label,
  .shortcut-row .set-desc {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .shortcut-row .set-label {
    font-weight: 400;
  }

  .shortcut-row .set-desc {
    font-size: 0.6875rem;
    line-height: 1.2;
  }

  .set-desc.conflict {
    color: var(--warning);
  }

  /* Las teclas son el boton para cambiarlas. */
  .key-button {
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border: 1px solid transparent;
    border-radius: 7px;
    background: transparent;
    font: inherit;
    cursor: pointer;
    transition: border-color var(--duration-fast);
  }

  .key-button:hover {
    border-color: var(--control-border);
  }

  .key-button.conflict {
    border-color: color-mix(in srgb, var(--warning) 60%, transparent);
  }

  .key-button.recording {
    height: 1.75rem;
    padding: 0 var(--space-3);
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--text-primary);
    font-size: 0.75rem;
  }

  .key-button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  /* --- Temas --------------------------------------------------------------- */

  .themes {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-auto-rows: minmax(0, 1fr);
    gap: var(--space-3);
    padding: var(--space-3);
  }

  .theme {
    position: relative;
    display: flex;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
    align-items: flex-start;
    justify-content: space-between;
    padding: var(--space-3);
    border: 1px solid;
    border-radius: var(--radius-sm);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .theme:hover {
    box-shadow: 0 0 0 1px var(--control-hover-border);
  }

  .theme.selected {
    box-shadow: 0 0 0 2px var(--accent);
  }

  .theme:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 3px;
  }

  /* Elegido y con el foco: un solo aro, mas grueso. */
  .theme.selected:focus-visible {
    outline: none;
    box-shadow: 0 0 0 4px var(--focus-ring);
  }

  .dots {
    display: flex;
    gap: 5px;
  }

  .dots i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }

  .theme-check {
    position: absolute;
    top: 9px;
    right: var(--space-3);
    display: inline-flex;
  }

  .theme-name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8125rem;
    font-weight: 500;
  }

  .theme-mode {
    display: inline-flex;
    opacity: 0.6;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
