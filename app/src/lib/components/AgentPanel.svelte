<script lang="ts">
  import { menuFocus } from "$lib/menuKeys";
  import { get } from "svelte/store";
  import { spaceConnections } from "$lib/stores/connection";
  import { connectionProfiles } from "$lib/stores/connectionProfiles";
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { Check, ChevronDown, Ellipsis, Minus, PanelBottom, PanelLeft, PanelRight, ShieldOff, X } from "@lucide/svelte";
  import AgentChooser from "$lib/components/AgentChooser.svelte";
  import AgentUsage from "$lib/components/AgentUsage.svelte";
  import AgentLogo, { SOON_AGENTS } from "$lib/components/AgentLogo.svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import TerminalSession from "$lib/components/TerminalSession.svelte";
  import { AGENT_NAMES, agentRowAccess, agentStatus, revokeAgentRows, type AgentConnection, type AgentKind, type AgentState, type AgentUsage as Usage } from "$lib/agent/bridge";
  import type { SessionTask } from "$lib/agent/tasks";
  import { backendText } from "$lib/backend";
  import { t } from "$lib/i18n";
  import { agentActivity, agentPlacement, type AgentSide } from "$lib/stores/agentPanel";
  import { tooltip } from "$lib/tooltip";

  // El panel del agente: una tarjeta mas del area de trabajo. Por dentro es la
  // terminal de su CLI; aca solo van elegirlo, moverlo y ocultarlo. Ocultarlo
  // no lo detiene.
  let { visible, side, profileId, connection, onpick, onhide, onerror }: {
    visible: boolean;
    side: AgentSide;
    profileId: string;
    // Lo que atiende a los agentes de esta ventana (lib/agent/actions.ts).
    connection: AgentConnection;
    // Uno elegido: Workspace sabe que hace falta (abrirlo, instalarlo...).
    onpick: (agent: AgentKind, state: AgentState) => void;
    onhide: () => void;
    onerror: (message: string) => void;
  } = $props();

  type Session = { key: number; agent: AgentKind; task: Extract<SessionTask, { agent: AgentKind }>; asksFolder: boolean; since: number; usage: Usage | null };
  const AGENTS: AgentKind[] = ["claude", "codex"];
  const SIDES: { side: AgentSide; icon: typeof PanelLeft }[] = [
    { side: "left", icon: PanelLeft },
    { side: "bottom", icon: PanelBottom },
    { side: "right", icon: PanelRight },
  ];

  // Una sesion por agente; se ve la del elegido.
  let sessions = $state<Session[]>([]);
  let chosen = $state<AgentKind | null>(null);
  let views = $state<Record<number, ReturnType<typeof TerminalSession> | undefined>>({});
  let chooser = $state<ReturnType<typeof AgentChooser>>();
  let nextKey = 1;
  const current = $derived(sessions.find((session) => session.agent === chosen) ?? null);
  // A la vista sin tomar el teclado: lo mostro un agente, no el usuario.
  let quiet = $state(false);

  export function focus() {
    quiet = false;
    if (current) views[current.key]?.focus();
    else chooser?.focus();
  }

  // Al frente si ya esta abierto.
  export function open(task: Session["task"]) {
    const { agent } = task;
    chosen = agent;
    if (!sessions.some((session) => session.agent === agent)) sessions.push({ key: nextKey++, agent, task, asksFolder: false, since: 0, usage: null });
    void tick().then(focus);
  }

  // Escribe en la conversacion del agente. `reference`: un texto que reemplaza
  // al que se señalo antes. false sin ninguno abierto.
  export function insert(text: string, reference = false): boolean {
    const session = current?.task.kind === "agent" ? current : sessions.find((item) => item.task.kind === "agent");
    const view = session && views[session.key];
    if (!session || !view) return false;
    chosen = session.agent;
    if (reference) view.refer(text);
    else view.insert(text);
    return true;
  }

  // Mostrar la terminal trae la conversacion de quien lo pidio.
  const attending = new Map<number, number>();
  function connectionOf(session: Session): AgentConnection {
    return {
      ...connection,
      onusage: (usage) => (session.usage = usage),
      async handle(action, args, signal, agent) {
        if (action === "show_terminal" && !visible) {
          quiet = true;
          chosen = session.agent;
        }
        attending.set(session.key, (attending.get(session.key) ?? 0) + 1);
        try {
          return await connection.handle(action, args, signal, agent);
        } finally {
          attending.set(session.key, attending.get(session.key)! - 1);
        }
      },
    };
  }

  const isWorking = (session: Session) => !!views[session.key]?.working() || (attending.get(session.key) ?? 0) > 0;

  // Su programa termino. Un inicio de sesion que salio bien sigue con su
  // agente; uno que falla al arrancar lo dice, porque su conversacion se va.
  const FAILED_START_MS = 5000;
  function ended(session: Session, code: number | null) {
    if (!sessions.some(({ key }) => key === session.key)) return;
    const { task, agent } = session;
    if (task.kind === "agent" && code) {
      const early = Date.now() - session.since < FAILED_START_MS;
      onerror($t(early ? "agent.failedStart" : "agent.closedEarly", { agent: AGENT_NAMES[agent] }));
    }
    remove(session.key);
    if (task.kind === "login" && code === 0) open({ kind: "agent", agent });
  }

  function remove(key: number) {
    if (interrupting === key) interrupting = null;
    const gone = sessions.find((session) => session.key === key);
    sessions = sessions.filter((session) => session.key !== key);
    if (gone?.agent === chosen) chosen = sessions.at(-1)?.agent ?? null;
    if (visible) void tick().then(focus);
  }

  // Con el agente trabajando se pregunta: lo que hacia se pierde.
  let interrupting = $state<number | null>(null);
  function end(session: Session) {
    if (isWorking(session)) interrupting = session.key;
    else remove(session.key);
  }

  // El boton de la barra dice si trabaja, aunque el panel este oculto.
  const running = $derived(sessions.length > 0);
  function report() {
    const working = sessions.some(isWorking);
    const now = get(agentActivity);
    if (now.agent !== chosen || now.working !== working) agentActivity.set({ ...now, agent: chosen, working });
  }
  $effect(() => {
    void chosen;
    const watch = running;
    untrack(report);
    if (!watch) return;
    const timer = setInterval(report, 500);
    return () => clearInterval(timer);
  });
  $effect(() => {
    const agent = chosen;
    agentActivity.update((now) => ({ ...now, agent }));
  });
  onDestroy(() => agentActivity.update((now) => ({ ...now, agent: null, working: false })));

  // --- Menus ---------------------------------------------------------------
  let menu = $state<{ kind: "agents" | "options"; left: number; top: number } | null>(null);
  let menuEl = $state<HTMLElement>();
  let menuTrigger: HTMLElement | null = null;
  let states = $state<Partial<Record<AgentKind, AgentState>>>({});
  // Las conexiones del espacio que ya comparten filas con algun agente.
  let receiving = $state<{ connection: number; name: string }[]>([]);

  async function sharing() {
    const open = $spaceConnections.flatMap((item) => {
      const connection = item.explorer?.context.connection;
      return connection === undefined ? [] : [{ connection, name: $connectionProfiles.find((profile) => profile.id === item.profileId)?.name ?? "" }];
    });
    const agents = await Promise.all(open.map((item) => agentRowAccess(item.connection)));
    return open.filter((_, index) => agents[index].length > 0);
  }

  async function openMenu(kind: "agents" | "options", event: MouseEvent) {
    if (menu?.kind === kind) return closeMenu(true);
    menuTrigger = event.currentTarget as HTMLElement;
    const box = menuTrigger.getBoundingClientRect();
    menu = { kind, left: box.left, top: box.bottom + 4 };
    if (kind === "agents") agentStatus().then((list) => list.forEach((item) => (states[item.agent] = item.state)), (error) => onerror(backendText(error)));
    else receiving = await sharing().catch((error) => (onerror(backendText(error)), []));
    await tick();
    if (!menuEl || !menu) return;
    const size = { width: menuEl.offsetWidth, height: menuEl.offsetHeight };
    menu.left = Math.max(8, Math.min(kind === "options" ? box.right - size.width : box.left, window.innerWidth - size.width - 8));
    if (menu.top + size.height > window.innerHeight - 8) menu.top = Math.max(8, box.top - size.height - 4);
    menuFocus(menuEl, menuEl.querySelector<HTMLElement>("button"));
  }

  function closeMenu(refocus: boolean) {
    menu = null;
    if (refocus) menuTrigger?.focus();
  }

  function onMenuKeydown(event: KeyboardEvent) {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      return closeMenu(true);
    }
    const items = [...(menuEl?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[at < 0 && next < 0 ? items.length - 1 : (next + items.length) % items.length]?.focus();
  }

  function pick(agent: AgentKind, state: AgentState) {
    closeMenu(false);
    if (sessions.some((session) => session.agent === agent)) {
      chosen = agent;
      void tick().then(focus);
    } else onpick(agent, state);
  }

  function move(next: AgentSide) {
    closeMenu(false);
    agentPlacement.update((placement) => ({ ...placement, side: next }));
    void tick().then(focus);
  }

  async function revoke(connection: number) {
    closeMenu(true);
    try {
      await revokeAgentRows(connection);
    } catch (error) {
      onerror(backendText(error));
    }
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    const target = event.target as Node;
    if (menu && !menuEl?.contains(target) && !menuTrigger?.contains(target)) closeMenu(false);
  }}
  onresize={() => closeMenu(false)}
/>

<section class="agent-panel" aria-label={$t("agent.open")}>
  <header>
    {#if chosen}
      <button type="button" class="name" aria-haspopup="menu" aria-expanded={menu?.kind === "agents"} aria-label={$t("agent.choose")} onclick={(event) => openMenu("agents", event)}>
        <AgentLogo agent={chosen} size={16} />
        <span>{AGENT_NAMES[chosen]}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
    {:else}
      <h2>{$t("agent.choose")}</h2>
    {/if}
    <div class="actions">
      {#if current?.usage}<AgentUsage agent={current.agent} usage={current.usage} />{/if}
      <button type="button" class="ui-icon-button" aria-haspopup="menu" aria-expanded={menu?.kind === "options"} aria-label={$t("agent.options")} use:tooltip={$t("agent.options")} onclick={(event) => openMenu("options", event)}>
        <Ellipsis size={16} aria-hidden="true" />
      </button>
      <button type="button" class="ui-icon-button" aria-label={$t("agent.hide")} use:tooltip={$t("agent.hide")} onclick={onhide}>
        <Minus size={16} aria-hidden="true" />
      </button>
    </div>
  </header>
  {#if current?.asksFolder}
    <p class="folder-hint" role="status">{$t("agent.asksFolder", { agent: AGENT_NAMES[current.agent] })}</p>
  {/if}
  <div class="body">
    {#if !current && visible}
      <AgentChooser bind:this={chooser} {onpick} {onerror} />
    {/if}
    {#each sessions as session (session.key)}
      <TerminalSession
        bind:this={views[session.key]}
        visible={visible && session.agent === chosen}
        focused={visible && !quiet && session.agent === chosen}
        {profileId}
        task={session.task}
        connection={connectionOf(session)}
        oninfo={() => (session.since = Date.now())}
        onexit={(code) => ended(session, code)}
        {onerror}
        onasksfolder={(asking) => (session.asksFolder = asking)}
      />
    {/each}
  </div>
</section>

{#if menu}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="ui-menu agent-menu"
    role="menu"
    aria-label={$t(menu.kind === "agents" ? "agent.choose" : "agent.options")}
    bind:this={menuEl}
    style:left={`${menu.left}px`}
    style:top={`${menu.top}px`}
    onkeydown={onMenuKeydown}
  >
    {#if menu.kind === "agents"}
      {#each AGENTS as agent (agent)}
        {@const state = states[agent]}
        <button type="button" role="menuitemradio" aria-checked={agent === chosen} class="ui-menu-item" disabled={!state && agent !== chosen} onclick={() => pick(agent, state ?? "ready")}>
          <AgentLogo {agent} size={16} />
          <span class="ui-menu-label">{AGENT_NAMES[agent]}</span>
          {#if sessions.find((session) => session.agent === agent)?.usage?.model}<span class="ui-menu-hint">{sessions.find((session) => session.agent === agent)?.usage?.model}</span>{/if}
          <span class="end">
            {#if agent !== chosen && sessions.some((session) => session.agent === agent && isWorking(session))}<span class="dot" aria-label={$t("agent.working", { agent: AGENT_NAMES[agent] })}></span>{/if}
            {#if agent === chosen}<Check size={14} aria-hidden="true" />
            {:else if state && state !== "ready"}{$t(`agent.state.${state}`)}{/if}
          </span>
        </button>
      {/each}
      <div class="ui-menu-separator" role="separator"></div>
      <div class="ui-menu-caption" role="presentation">{$t("agent.state.soon")}</div>
      <div class="soon">
        {#each SOON_AGENTS as item (item.id)}
          <span role="img" aria-label={item.name} use:tooltip={{ label: item.name, note: $t("agent.state.soon") }}><AgentLogo agent={item.id} size={16} /></span>
        {/each}
      </div>
    {:else}
      <div class="sides" role="group" aria-label={$t("agent.side")}>
        {#each SIDES as option (option.side)}
          {@const Icon = option.icon}
          <button type="button" role="menuitemradio" aria-checked={option.side === side} aria-label={$t(`agent.side.${option.side}`)} use:tooltip={$t(`agent.side.${option.side}`)} onclick={() => move(option.side)}>
            <Icon size={16} aria-hidden="true" />
          </button>
        {/each}
      </div>
      {#each receiving as item (item.connection)}
        <button type="button" role="menuitem" class="ui-menu-item" onclick={() => revoke(item.connection)}>
          <ShieldOff size={14} aria-hidden="true" /><span class="ui-menu-label">{$t("agent.revoke")}</span>
          {#if $spaceConnections.length > 1}<span class="ui-menu-hint">{item.name}</span>{/if}
        </button>
      {/each}
      {#if current}
        {@const session = current}
        <button type="button" role="menuitem" class="ui-menu-item" onclick={() => { closeMenu(false); end(session); }}>
          <X size={14} aria-hidden="true" /><span>{$t("agent.end")}</span>
        </button>
      {/if}
    {/if}
  </div>
{/if}

{#if interrupting !== null}
  {@const session = sessions.find(({ key }) => key === interrupting)}
  {#if session}
    <ConfirmDialog
      title={$t("agent.interrupt.title", { agent: AGENT_NAMES[session.agent] })}
      message={$t("agent.interrupt.message")}
      confirmLabel={$t("common.close")}
      onconfirm={() => remove(session.key)}
      oncancel={() => {
        interrupting = null;
        focus();
      }}
    />
  {/if}
{/if}

<style>
  .agent-panel {
    display: flex;
    height: 100%;
    min-height: 0;
    flex-direction: column;
  }

  header {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
    height: var(--card-header);
    padding: 0 var(--space-2);
    box-sizing: border-box;
  }

  h2 {
    margin: 0;
    padding-left: var(--space-2);
    overflow: hidden;
    font-size: 0.8125rem;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    display: flex;
    min-width: 0;
    height: 1.75rem;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
  }

  .name :global(svg:last-child) {
    color: var(--text-secondary);
  }

  .name:hover,
  .name[aria-expanded="true"],
  .actions .ui-icon-button[aria-expanded="true"] {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
  }

  .name:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .actions {
    display: flex;
    margin-left: auto;
    gap: 2px;
  }

  .folder-hint {
    flex: none;
    margin: 0;
    padding: var(--space-1) var(--space-4) var(--space-2);
    color: var(--text-primary);
    font-size: 0.8125rem;
  }

  .body {
    position: relative;
    min-height: 0;
    flex: 1;
  }

  .agent-menu {
    position: fixed;
    z-index: 1000;
    min-width: 13rem;
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }

  /* Todavia no se pueden elegir. */
  .soon {
    display: flex;
    justify-content: space-between;
    padding: var(--space-1) var(--space-2) var(--space-2);
    color: var(--text-secondary);
  }

  .soon span {
    display: grid;
    opacity: 0.6;
  }

  .end {
    display: inline-flex;
    align-items: center;
    margin-left: auto;
    padding-left: var(--space-4);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  [aria-checked="true"] .end {
    color: var(--accent);
  }

  /* Donde va: tres lugares, tres iconos. */
  .sides {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
    padding: 2px;
  }

  .sides button {
    display: grid;
    height: 2rem;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .sides button:hover,
  .sides button:focus-visible {
    outline: none;
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--text-primary);
  }

  .sides button[aria-checked="true"] {
    box-shadow: inset 0 -2px 0 var(--accent);
    background: color-mix(in srgb, var(--text-primary) 10%, transparent);
    color: var(--accent);
  }
</style>
