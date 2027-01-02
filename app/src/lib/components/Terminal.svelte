<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";
  import { Minus, X } from "@lucide/svelte";
  import { tabScroll } from "$lib/tabScroll";
  import WorkIcon from "$lib/components/icons/WorkIcon.svelte";
  import { moveItem, reorderable } from "$lib/reorder";
  import { glide, tabEnter, tabExit } from "$lib/motion";
  import { sessionMount } from "$lib/sessionMount";
  import { t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";
  import { editorPalette } from "$lib/theming/theme";
  import TerminalSession from "$lib/components/TerminalSession.svelte";
  import MosaicArea from "$lib/components/MosaicArea.svelte";
  import AllTabsButton from "$lib/components/AllTabsButton.svelte";
  import NewTerminalButton from "$lib/components/NewTerminalButton.svelte";
  import TilePicker from "$lib/components/TilePicker.svelte";
  import { leaves, neighbor, place, WHOLE, type Mosaic, type Side } from "$lib/workspace/mosaic";
  import { choose, emptyGroups, groupTabs, mergeGroup, moveTab, normalizeGroups, shiftTab, type TabGroups } from "$lib/workspace/tabGroups";
  import type { SessionTask } from "$lib/agent/tasks";
  import { TERMINAL_KEY, type TerminalInfo, type TerminalTab } from "$lib/terminal";
  import { registerCommands } from "$lib/workspace/commands";
  import { registerTabCommands } from "$lib/workspace/tabCommands";

  // Las terminales de la fila de abajo. Los agentes tienen su panel
  // (AgentPanel.svelte).
  let { visible, profileId, onerror, onback, backKeys = "", start = { kind: "shell" }, lead, leadKeys = [], onlead, onsessions }: {
    visible: boolean;
    profileId: string;
    onerror: (message: string) => void;
    onback: () => void;
    backKeys?: string;
    // La primera sesion al abrirse.
    start?: SessionTask;
    // Las pestañas del resultado, delante de las sesiones: la fila es una
    // sola. Sus claves, para recorrerla con el teclado.
    lead?: Snippet;
    leadKeys?: string[];
    onlead?: (key: string) => void;
    // Las sesiones abiertas, para la fila del resultado.
    onsessions: (sessions: TerminalTab[]) => void;
  } = $props();

  // `named`: el usuario le puso nombre.
  type Session = { key: string; label: string; named?: boolean; info: TerminalInfo | null; closing?: boolean; since?: number; task: SessionTask };
  let sessions = $state<Session[]>([]);
  let layout = $state<TabGroups>(emptyGroups("t0"));
  let root: HTMLDivElement;
  let mosaic = $state<ReturnType<typeof MosaicArea>>();
  let bodies = $state<Record<string, HTMLDivElement | undefined>>({});
  let views = $state<Record<string, ReturnType<typeof TerminalSession> | undefined>>({});
  let renaming = $state<string | null>(null);
  let renameValue = $state("");
  let renameInput = $state<HTMLInputElement>();
  let pickerOpen = $state(false);
  let nextKey = 1;
  let nextGroup = 1;
  const open = $derived(sessions.filter((session) => !session.closing));
  // El orden visual puede cambiar; el orden de montaje debe ser fijo para
  // que Svelte no reordene los nodos que ya trasladamos a sus grupos.
  const mounted = $derived([...sessions].sort((a, b) => Number(a.key) - Number(b.key)));
  const keys = $derived(open.map((session) => session.key));
  const active = $derived(layout.selected[layout.focus]);
  const grouped = $derived(leaves(layout.tree).length > 1);
  const pickerItems = $derived(open.filter(s => !Object.values(layout.selected).includes(s.key))
    .map(s => ({ id: s.key, title: s.label, icon: "console" as const })));

  // Los grupos que todavia estan cerrando su ultima pestaña siguen hasta
  // terminar la salida. Ninguna pestaña en salida puede recibir el foco.
  function arrange(next: TabGroups) {
    const normalized = normalizeGroups(next, sessions.map(s => s.key));
    for (const group of leaves(normalized.tree)) {
      const mine = groupTabs(normalized, group, keys);
      if (!mine.includes(normalized.selected[group])) {
        if (mine.length) normalized.selected[group] = mine.at(-1)!;
        else delete normalized.selected[group];
      }
    }
    layout = normalized;
    void tick().then(() => visible && focus());
  }

  export function focus() { if (active) views[active]?.focus(); }

  // Otra sesion en el grupo enfocado.
  export function openSession(task: SessionTask) { add(layout.focus, task); }

  export function select(key: string) {
    if (!keys.includes(key)) return;
    layout = choose(layout, key);
    void tick().then(() => visible && focus());
  }

  function focusGroup(group: string) {
    if (layout.focus !== group) layout = { ...layout, focus: group };
  }

  // «bash», «bash (2)»...
  function numbered(name: string): string {
    const taken = new Set(open.map((session) => session.label));
    if (!taken.has(name)) return name;
    for (let number = 2; ; number++) if (!taken.has(`${name} (${number})`)) return `${name} (${number})`;
  }

  function started(session: Session, info: TerminalInfo) {
    session.info = info;
    session.since = Date.now();
    // Cual es el shell del usuario se sabe al abrirlo.
    if (session.task.kind !== "shell" || session.task.shell || session.named || !info.shell) return;
    session.label = "";
    session.label = numbered(info.shell);
  }

  function add(group = layout.focus, task: SessionTask = { kind: "shell" }): string {
    const label = numbered(task.kind === "database" ? $t("workspace.terminal.database") : ((task.kind === "shell" && task.shell) || $t("workspace.terminal.title")));
    const key = String(nextKey++);
    sessions = [...sessions, { key, label, info: null, task }];
    arrange({ ...layout, focus: group, member: { ...layout.member, [key]: group }, selected: { ...layout.selected, [group]: key } });
    return key;
  }

  // Su programa termino. Un cliente de la base que falla al conectar se queda:
  // ahi esta escrito por que.
  const FAILED_START_MS = 5000;
  function ended(session: Session, code: number | null) {
    if (session.task.kind === "database" && code && Date.now() - (session.since ?? Date.now()) < FAILED_START_MS) return;
    close(session.key);
  }

  function reorderSessions(group: string, from: number, to: number) {
    const mine = open.filter(s => layout.member[s.key] === group);
    const moved = moveItem(mine, from, to);
    let index = 0;
    sessions = sessions.map(s => !s.closing && layout.member[s.key] === group ? moved[index++] : s);
  }

  export function close(key: string) {
    const session = open.find(s => s.key === key);
    if (!session) return;
    const group = layout.member[key];
    const mine = groupTabs(layout, group, keys);
    const index = mine.indexOf(key);
    session.closing = true;
    if (renaming === key) renaming = null;
    if (layout.selected[group] === key) {
      const selected = { ...layout.selected };
      const replacement = mine[index + 1] ?? mine[index - 1];
      if (replacement) selected[group] = replacement;
      else delete selected[group];
      layout = { ...layout, selected };
    }
    // Oculta no hay animacion de salida que esperar.
    if (!visible) remove(key);
    else if (open.length === 0) onback();
    else void tick().then(() => visible && focus());
  }

  function remove(key: string) {
    if (!sessions.some(s => s.key === key && s.closing)) return;
    sessions = sessions.filter(s => s.key !== key);
    arrange(layout);
  }

  async function startRename(session: Session) {
    renaming = session.key;
    renameValue = session.label;
    await tick();
    renameInput?.focus();
    renameInput?.select();
  }

  function finishRename(save: boolean) {
    const session = sessions.find(s => s.key === renaming);
    renaming = null;
    if (!save || !session || !renameValue.trim() || renameValue.trim() === session.label) return;
    session.label = renameValue.trim();
    session.named = true;
  }

  let pendingDrag: { key: string; from: string } | null = null;
  function beginDrag(key: string, event: PointerEvent, source: HTMLElement, grab: { x: number; y: number }): boolean {
    if (!mosaic || !keys.includes(key)) return false;
    const from = layout.member[key];
    pendingDrag = { key, from };
    return mosaic.beginDrag(`t${nextGroup++}`, event, {
      source, grab, origin: from, merge: true,
      vacate: groupTabs(layout, from, keys).length === 1 ? from : undefined,
      landing: () => root.querySelector<HTMLElement>(`[data-session-key="${key}"]:not([data-tab-closing])`),
    });
  }

  function dropInNewGroup(tree: Mosaic, group: string) {
    const drag = pendingDrag;
    pendingDrag = null;
    if (drag && keys.includes(drag.key)) arrange(moveTab({ ...layout, tree }, drag.key, group, keys));
  }

  function dropInGroup(group: string) {
    const drag = pendingDrag;
    pendingDrag = null;
    if (drag && keys.includes(drag.key) && group !== drag.from) arrange(moveTab(layout, drag.key, group, keys));
  }

  function pickTile(key: string | null, side: "right" | "bottom", whole: boolean) {
    const group = `t${nextGroup++}`;
    const tree = place(layout.tree, whole ? WHOLE : layout.focus, group, side);
    if (mosaic && !mosaic.fits(tree)) { onerror($t("mosaic.noRoom")); return; }
    pickerOpen = false;
    const chosen = key ?? add();
    arrange(moveTab({ ...layout, tree }, chosen, group, sessions.filter(s => !s.closing).map(s => s.key)));
  }

  const focused = () => visible && !!root?.contains(document.activeElement);
  $effect(() => {
    const cleanupTabs = registerTabCommands("results", {
      keys: () => [...leadKeys, ...groupTabs(layout, layout.focus, keys)],
      current: () => active ?? null,
      select: (key) => (leadKeys.includes(key) ? onlead?.(key) : select(key)),
      applies: focused,
    });
    const shift = (step: 1 | -1) => () => {
      if (!focused() || !active) return false;
      const moved = shiftTab(layout, active, step, keys);
      if (moved && "from" in moved) reorderSessions(moved.group, moved.from, moved.to);
      else if (moved) arrange(moved);
    };
    const cleanup = registerCommands("results", {
      "move-tab-left": shift(-1),
      "move-tab-right": shift(1),
      "rename-query-console": () => {
        const session = focused() && open.find(s => s.key === active);
        if (!session) return false;
        void startRename(session);
      },
      "tile-console": () => { if (!focused()) return false; pickerOpen = true; },
      "untile-console": () => {
        if (!focused()) return false;
        const merged = mergeGroup(layout, layout.focus);
        if (merged) arrange(merged);
        return true;
      },
    });
    const cleanupSessions = registerCommands("global", {
      "new-terminal-session": () => focused() && (add(), true),
      "close-terminal-session": () => focused() && !!active && (close(active), true),
    });
    return () => { cleanupTabs(); cleanup(); cleanupSessions(); };
  });

  $effect(() => {
    if (visible) untrack(() => open.length === 0 && add(layout.focus, start));
    else pickerOpen = false;
  });

  $effect(() => onsessions(open.map(({ key, label, info }) => ({ key: `${TERMINAL_KEY}${key}`, label, hint: info ? `${info.shell}\n${info.cwd}` : label }))));
</script>

<div class="terminal-dock" bind:this={root}>
  <MosaicArea
    bind:this={mosaic}
    tree={layout.tree}
    focused={layout.focus}
    minSize={{ row: 220, column: 130 }}
    label={(group) => sessions.find(s => s.key === layout.selected[group])?.label ?? $t("workspace.terminal.title")}
    onresize={(tree) => (layout = { ...layout, tree })}
    onarrange={dropInNewGroup}
    onmerge={dropInGroup}
    onfocus={focusGroup}
    stripHeight={40}
  >
    {#snippet tile(group: string)}
      <div class="terminal-group">
        <div class="result-tabs tab-strip terminal-strip" class:dimmed={grouped && group !== layout.focus}
          style:--terminal-bg={$editorPalette.background}>
          <div class="result-tabs-scroll" role="tablist" aria-label={$t("workspace.terminal.title")}
            use:glide={".result-tab.active"}
            use:tabScroll={`${layout.selected[group]}|${sessions.length}`}
            use:reorderable={{ items: ".session:not([data-tab-closing])",
              onmove: (from, to) => reorderSessions(group, from, to),
              detach: (tab, event, grab) => !!tab.dataset.sessionKey && beginDrag(tab.dataset.sessionKey, event, tab, grab) }}>
            {#if group === leaves(layout.tree)[0]}{@render lead?.()}{/if}
            {#each open.filter(s => layout.member[s.key] === group) as session (session.key)}
              <div class="result-tab closable session" class:active={session.key === layout.selected[group]}
                data-session-key={session.key} in:tabEnter out:tabExit onoutroend={() => remove(session.key)}>
                {#if renaming === session.key}
                  <input class="rename-input" aria-label={$t("workspace.terminal.renameAria")} bind:this={renameInput} bind:value={renameValue}
                    onkeydown={(event) => { event.stopPropagation(); if (event.key === "Enter") finishRename(true); if (event.key === "Escape") finishRename(false); }}
                    onblur={() => finishRename(true)} />
                {:else}
                  <button type="button" role="tab" class="tab-select" aria-selected={session.key === layout.selected[group]}
                    use:tooltip={session.info?.shell ? { label: session.info.shell, note: session.info.cwd, heading: true } : session.label}
                    onclick={() => select(session.key)} ondblclick={() => startRename(session)}
                    onkeydown={(event) => event.key === "F2" && startRename(session)}>
                    <WorkIcon kind="terminal" /><span>{session.label}</span>
                  </button>
                {/if}
                <button type="button" class="tab-close" aria-label={$t("results.tab.close", { name: session.label })} onclick={() => close(session.key)}>
                  <X size={11} aria-hidden="true" />
                </button>
              </div>
            {/each}
          </div>
          <AllTabsButton />
          <NewTerminalButton onnew={(task) => add(group, task)} />
          {#if !lead}
            <button type="button" class="ui-icon-button hide" aria-label={$t("workspace.terminal.hide")}
              use:tooltip={{ label: $t("workspace.terminal.hide"), shortcut: backKeys }} onclick={onback}>
              <Minus size={16} aria-hidden="true" />
            </button>
          {/if}
        </div>
        <div class="sessions-body" style:background={$editorPalette.background} bind:this={bodies[group]}></div>
      </div>
    {/snippet}
    {#if pickerOpen}
      <TilePicker items={pickerItems} label={$t("mosaic.picker.label")} placeholder={$t("mosaic.picker.search")}
        newLabel={$t("workspace.terminal.new")} onpick={pickTile}
        onclose={(refocus) => { pickerOpen = false; if (refocus) focus(); }} />
    {/if}
  </MosaicArea>
  <!-- Lista estable de componentes, independiente del arbol de grupos.
       Solo se traslada su nodo: el PTY, xterm y su buffer siguen vivos. -->
  {#each mounted as session (session.key)}
    <div class="session-slot" use:sessionMount={bodies[layout.member[session.key]]}>
      <TerminalSession bind:this={views[session.key]}
        visible={visible && !session.closing && layout.selected[layout.member[session.key]] === session.key}
        focused={visible && active === session.key} {profileId} task={session.task}
        oninfo={(info) => started(session, info)} onexit={(code) => ended(session, code)} {onerror} />
    </div>
  {/each}
</div>

<style>
  /* La fila sobre el fondo de la terminal, apenas distinto: se nota que es
     otro espacio que el de los datos. */
  .terminal-strip {
    --tab-strip-bg: var(--terminal-bg);
  }

  /* Como el de las pestañas de las consolas. */
  .rename-input {
    width: 7rem;
    min-width: 0;
    padding: 2px var(--space-1);
    border: 1px solid var(--focus-ring);
    border-radius: calc(var(--radius-sm) - 2px);
    outline: none;
    background: var(--surface);
    color: var(--text-primary);
    font: inherit;
  }

  .hide {
    margin-left: auto;
  }

  .terminal-dock, .terminal-group {
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
  }

  .terminal-dock { position: relative; }
  .sessions-body { position: relative; flex: 1; min-height: 0; }
  .session-slot { position: absolute; inset: 0; pointer-events: none; }
</style>
