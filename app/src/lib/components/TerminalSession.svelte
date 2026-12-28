<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import { get } from "svelte/store";
  import type { Terminal as Xterm, ITheme } from "@xterm/xterm";
  import type { FitAddon } from "@xterm/addon-fit";
  import { onePerFrame } from "$lib/onePerFrame";
  import { editorPalette } from "$lib/theming/theme";
  import { sqlFolders } from "$lib/stores/sqlFolders";
  import { connection as openedConnection, connectionIdOf, connectToProfile, databaseClientTarget, targetProfileId } from "$lib/stores/connection";
  import { connectionProfiles } from "$lib/stores/connectionProfiles";
  import { t } from "$lib/i18n";
  import type { EditorPalette } from "$lib/theming/palettes";
  import { backendText } from "$lib/backend";
  import { startAgentSession, type AgentConnection } from "$lib/agent/bridge";
  import type { SessionTask } from "$lib/agent/tasks";
  import { ackTerminal, closeTerminal, createTerminal, resizeTerminal, writeTerminal, type TerminalInfo } from "$lib/terminal";

  // Una sesion de la terminal: su xterm y su shell. Oculta (visible = false)
  // deja el shell y el buffer como estan; desmontarla cierra el shell. El
  // buffer es el de xterm: la salida no pasa por ningun store.
  let {
    visible,
    focused = visible,
    profileId,
    task,
    connection,
    oninfo,
    onexit,
    onerror,
    onasksfolder,
  }: {
    visible: boolean;
    focused?: boolean;
    // El shell arranca en la carpeta SQL de este perfil; sin ella, en HOME.
    profileId: string;
    // Lo que corre: el shell, el cliente de la base o el CLI de un agente.
    task: SessionTask;
    // Solo la de un agente.
    connection?: AgentConnection;
    oninfo: (info: TerminalInfo) => void;
    // El programa termino: el dueño quita la sesion. Su codigo, si lo dio.
    onexit: (code: number | null) => void;
    onerror: (message: string) => void;
    // El CLI del agente pregunta (o deja de preguntar) si confia en su carpeta.
    onasksfolder?: (asking: boolean) => void;
  } = $props();

  // Lo procesado por xterm se confirma al backend de a 64 KiB (no por tecla);
  // el backend para de leer con 1 MiB sin confirmar.
  const ACK_BYTES = 64 * 1024;
  // La misma pila monoespaciada que el resto de la app.
  const FONT_FAMILY = 'ui-monospace, SFMono-Regular, "SF Mono", "JetBrains Mono", Consolas, monospace';

  let host: HTMLDivElement;
  let info: TerminalInfo | null = null;
  let term: Xterm | null = null;
  let fit: FitAddon | null = null;
  let observer: ResizeObserver | null = null;
  let unsubscribeTheme: (() => void) | null = null;
  let destroyed = false;
  let processed = 0;
  // El canal nativo puede entregar `yes` mucho mas rapido de lo que WebKit
  // pinta. Agruparlo por cuadros deja que input, layout y pintura respiren;
  // la confirmacion al backend sigue ocurriendo solo despues de que xterm lo
  // proceso, asi que conserva la contrapresion del PTY.
  // Un lote grande hace que el parser de xterm ocupe el hilo principal por
  // cientos de milisegundos con productores continuos como `yes`.
  const OUTPUT_BATCH = 16 * 1024;
  let outputQueue: Uint8Array[] = [];
  let queuedBytes = 0;
  let outputWriting = false;
  let outputFrame: number | null = null;

  function written(bytes: number) {
    processed += bytes;
    if (processed < ACK_BYTES || !info) return;
    void ackTerminal(info.id, processed).catch(() => {});
    processed = 0;
  }

  function flushOutput() {
    outputFrame = null;
    if (destroyed || outputWriting || !term || queuedBytes === 0) return;
    const size = Math.min(queuedBytes, OUTPUT_BATCH);
    const batch = new Uint8Array(size);
    let at = 0;
    while (at < size) {
      const chunk = outputQueue[0]!;
      const take = Math.min(chunk.length, size - at);
      batch.set(chunk.subarray(0, take), at);
      at += take;
      queuedBytes -= take;
      if (take === chunk.length) outputQueue.shift();
      else outputQueue[0] = chunk.subarray(take);
    }
    outputWriting = true;
    term.write(batch, () => {
      outputWriting = false;
      written(size);
      if (task.kind === "agent" && onasksfolder) watchFolder.set(undefined);
      if (queuedBytes && !destroyed) outputFrame = requestAnimationFrame(flushOutput);
    });
  }

  // Un CLI pinta sin parar mientras trabaja y calla mientras espera. Lo que
  // pinta como eco de una tecla no cuenta.
  const WORKING_MS = 1200;
  let lastOutput = 0;
  let lastInput = 0;
  export function working(): boolean {
    const now = Date.now();
    return task.kind === "agent" && now - lastOutput < WORKING_MS && now - lastInput > WORKING_MS;
  }

  // Al arrancar por primera vez el CLI pregunta, en ingles, si confia en la
  // carpeta. Se mira lo que hay en pantalla hasta que deja de preguntar.
  let askingFolder = false;
  const watchFolder = onePerFrame(() => {
    if (!term || destroyed) return;
    const { active } = term.buffer;
    let text = "";
    for (let row = 0; row < term.rows; row++) text += ` ${active.getLine(active.baseY + row)?.translateToString(true) ?? ""}`;
    const asking = /\btrust\b[^?]*\b(folder|directory|files)\b/i.test(text) && /\b(yes|no)\b/i.test(text);
    if (asking === askingFolder) return;
    askingFolder = asking;
    onasksfolder?.(asking);
  });

  function enqueueOutput(bytes: Uint8Array) {
    lastOutput = Date.now();
    outputQueue.push(bytes);
    queuedBytes += bytes.length;
    if (!outputWriting && outputFrame === null) outputFrame = requestAnimationFrame(flushOutput);
  }

  function themeOf(palette: EditorPalette): ITheme {
    return {
      background: palette.background,
      foreground: palette.foreground,
      cursor: palette.caret,
      cursorAccent: palette.background,
      selectionBackground: palette.selection,
    };
  }

  // Un cambio de tamaño por cuadro, y al backend solo si cambia la
  // cuadricula (no cada pixel). Oculta mide 0: no se toca.
  const refit = onePerFrame(() => {
    if (!term || !fit || !info || host.clientWidth === 0) return;
    const proposed = fit.proposeDimensions();
    if (!proposed || (proposed.cols === term.cols && proposed.rows === term.rows)) return;
    fit.fit();
    void resizeTerminal(info.id, term.cols, term.rows).catch(() => {});
  });

  // Ctrl+Shift+C y Ctrl+Shift+V: lo unico que no va al shell. Con el
  // portapapeles del WebView, como el editor SQL.
  function clipboardKeys(event: KeyboardEvent): boolean {
    if (event.type !== "keydown" || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return true;
    if (event.code === "KeyC") {
      event.preventDefault();
      const selection = term?.getSelection();
      if (selection) void navigator.clipboard.writeText(selection).catch(() => {});
      return false;
    }
    if (event.code === "KeyV") {
      event.preventDefault();
      void navigator.clipboard
        .readText()
        .then((text) => text && term?.paste(text))
        .catch(() => {});
      return false;
    }
    return true;
  }

  // Deja `text` escrito en el shell cuando ya dibujo su linea de entrada: lo
  // que llega antes se pierde o se ve dos veces.
  function typeAhead(id: number, text: string) {
    const quiet = 250;
    const started = Date.now();
    let seen = -1;
    // Si el usuario empieza a escribir, la linea es suya.
    let typing = false;
    const input = term?.onKey(() => (typing = true));
    const timer = setInterval(() => {
      const received = term?.buffer.active.cursorX ?? 0;
      if (destroyed || typing) return stop();
      if ((received === 0 || received !== seen) && Date.now() - started < 5000) {
        seen = received;
        return;
      }
      stop();
      void writeTerminal(id, text).catch(() => {});
    }, quiet);
    const stop = () => {
      clearInterval(timer);
      input?.dispose();
    };
  }

  // La conexion de la consola activa puede no estar abierta todavia.
  async function clientTarget(id: string) {
    const profile = get(connectionProfiles).find((item) => item.id === id);
    if (profile && connectionIdOf(id) === null) {
      const result = await connectToProfile(profile);
      if (!result.ok) {
        const key = result.reason === "no-password" ? "connections.target.noPassword" : "connections.target.failed";
        throw new Error(get(t)(key, { name: profile.name }));
      }
    }
    return databaseClientTarget(id);
  }

  onMount(async () => {
    const [{ Terminal }, { FitAddon }] = await Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
      import("@xterm/xterm/css/xterm.css"),
    ]);
    if (destroyed) return;
    term = new Terminal({
      scrollback: 5000,
      cursorBlink: false,
      // Los grises de un CLI, legibles sobre cualquier tema. xterm exige la
      // mitad al texto atenuado, y con el se pinta lo que escribio el usuario.
      minimumContrastRatio: task.kind === "agent" ? 9 : 4.5,
      fontFamily: FONT_FAMILY,
      fontSize: 13,
    });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();
    unsubscribeTheme = editorPalette.subscribe((palette) => {
      if (term) term.options.theme = themeOf(palette);
    });
    const opened = term;
    try {
      const callbacks = { output: enqueueOutput, exit: (code: number | null) => onexit(code) };
      if (task.kind === "agent" && connection) {
        // Sin la contraseña de la base: el agente solo llega a sus herramientas.
        info = (await startAgentSession(task.agent, opened.cols, opened.rows, { ...connection, ...callbacks })).terminal;
      } else {
        const client = task.kind === "database" ? await clientTarget(get(targetProfileId) ?? get(openedConnection).profileId ?? profileId) : null;
        const folder = get(sqlFolders).folderByProfile[profileId] ?? null;
        info = await createTerminal(opened.cols, opened.rows, folder, callbacks, { client, login: task.kind === "login" ? task.agent : null, shell: task.kind === "shell" ? task.shell : null });
      }
    } catch (error) {
      onerror(backendText(error));
      onexit(null);
      return;
    }
    if (destroyed) {
      void closeTerminal(info.id).catch(() => {});
      return;
    }
    oninfo(info);
    const id = info.id;
    if (task.kind === "shell" && task.typed) typeAhead(id, task.typed);
    // Solo lo que se escribe: ni las flechas, ni el foco o el raton, que
    // tambien llegan por onData.
    if (task.kind === "agent") opened.onKey(({ domEvent }) => domEvent.key.length === 1 && !domEvent.ctrlKey && !domEvent.metaKey && connection?.ontyping?.());
    opened.onData((data) => {
      lastInput = Date.now();
      // Ni el foco ni el raton escriben: lo demas ya es texto del usuario.
      if (!placing && !/^\x1b\[(?:[IO]$|[<M])/.test(data)) reference = 0;
      // Ctrl+Z suspenderia el CLI sin un shell que lo reanude: se quedaria muerto.
      if (task.kind === "agent" && data === "\x1a") return;
      void writeTerminal(id, data).catch(() => {});
    });
    opened.onBinary((data) => void writeTerminal(id, data, true).catch(() => {}));
    opened.attachCustomKeyEventHandler(clipboardKeys);
    observer = new ResizeObserver(() => refit.set(undefined));
    observer.observe(host);
    if (visible && focused) opened.focus();
  });

  onDestroy(() => {
    destroyed = true;
    observer?.disconnect();
    refit.cancel();
    watchFolder.cancel();
    if (outputFrame !== null) cancelAnimationFrame(outputFrame);
    outputFrame = null;
    outputQueue = [];
    unsubscribeTheme?.();
    // Si el shell ya termino, el backend ya no la tiene: no hay nada que
    // decir.
    if (info) void closeTerminal(info.id).catch(() => {});
    term?.dispose();
    term = null;
    fit = null;
  });

  export function focus() { if (visible) term?.focus(); }

  // Como si se pegara: un dialogo del CLI no lo toma por una respuesta.
  export function insert(text: string) {
    reference = 0;
    term?.paste(text);
  }

  // La pieza o el dato señalado: reemplaza al anterior si desde entonces no se
  // escribio nada; vacio, solo lo borra.
  let reference = 0;
  let placing = false;
  export function refer(text: string) {
    if (!term || !info) return;
    placing = true;
    if (reference > 0) term.input("\x7f".repeat(reference), false);
    if (text) term.paste(text);
    placing = false;
    reference = [...text].length;
  }

  // Varias sesiones pueden verse a la vez; solo una recibe el teclado.
  $effect(() => {
    // Primero se traslada el nodo a su nuevo grupo. Enfocarlo antes hacia
    // que focusin activara el grupo anterior durante un movimiento.
    if (visible && focused) void tick().then(() => {
      if (visible && focused && !destroyed) term?.focus();
    });
  });
</script>

<div class="terminal-host" class:hidden={!visible} data-terminal bind:this={host}></div>

<style>
  /* Todas en el mismo lugar; las ocultas con visibility, no display: none,
     para que xterm no se re-mida ni re-pinte al volver a mostrarse. */
  .terminal-host {
    position: absolute;
    inset: 0;
    pointer-events: auto;
    /* Sin aire arriba: la fila de sesiones ya deja el suyo bajo la pestaña. */
    padding: 0 0 0 var(--space-3);
  }

  .terminal-host.hidden {
    visibility: hidden;
    pointer-events: none;
  }

  .terminal-host :global(.xterm) {
    height: 100%;
  }

  /* xterm.css pinta el viewport de negro; debajo de la ultima fila tiene
     que verse el fondo del tema. */
  .terminal-host :global(.xterm .xterm-viewport) {
    background-color: transparent;
  }
</style>
