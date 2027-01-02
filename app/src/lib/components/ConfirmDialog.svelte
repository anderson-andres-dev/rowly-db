<script lang="ts">
  import { ICON_STROKE_STRONG } from "$lib/iconStroke";
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { LoaderCircle, TriangleAlert } from "@lucide/svelte";
  import { closeOnAbort, ignoresTyping } from "$lib/agent/promptDialog";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { blocksHeldEnter, confirmsOnEnter } from "$lib/dialogKeys";
  import { holdEditorFocus } from "$lib/editor/dialogFocus";
  import { highlightSql } from "$lib/editor/highlight";
  import { t } from "$lib/i18n";
  import { unfold } from "$lib/motion";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { tooltip } from "$lib/tooltip";

  // El aviso de la app: un icono, la pregunta con el nombre de lo que toca, a
  // lo mas una linea con la consecuencia, donde ocurre y los botones. Todas
  // las confirmaciones pasan por aqui (styles/alert-dialog.css). Se entiende
  // sin leer SQL: el codigo queda plegado para quien lo quiera ver.
  let {
    name = "",
    title,
    message = "",
    error = "",
    tone = "danger",
    icon: Icon = TriangleAlert,
    confirmLabel = "",
    cancelLabel,
    alternateLabel,
    destructive = tone === "danger",
    profile = null,
    place = "",
    statements = [],
    failed = null,
    ready = true,
    busy = false,
    locked = false,
    stay = false,
    dismiss = false,
    enterConfirms = false,
    signal,
    children,
    details,
    detailsLabel = ["", ""],
    onconfirm,
    onalternate,
    oncancel,
  }: {
    // La clase con que lo encuentran las pruebas.
    name?: string;
    title: string;
    message?: string;
    // Lo que respondio el servidor al intentarlo.
    error?: string;
    // danger: se pierde algo. warning: pide atencion. accent: solo pregunta.
    tone?: "danger" | "warning" | "accent";
    icon?: typeof TriangleAlert;
    // Sin el, el aviso solo informa.
    confirmLabel?: string;
    cancelLabel?: string;
    // Otra salida, en rojo suave («No guardar»).
    alternateLabel?: string;
    // El boton que confirma, en rojo.
    destructive?: boolean;
    // La conexion donde ocurre, y lo que se dice de ella si no es su nombre.
    profile?: ConnectionProfile | null;
    place?: string;
    // Lo que se va a ejecutar, y cual fallo.
    statements?: readonly string[];
    failed?: number | null;
    ready?: boolean;
    // Trabajando; con `locked`, ademas, no se puede cerrar.
    busy?: boolean;
    locked?: boolean;
    // Confirmar no lo cierra: lo cierra `dismiss`, y oncancel dice que termino.
    stay?: boolean;
    dismiss?: boolean;
    // Solo donde no se pierde nada: Enter confirma.
    enterConfirms?: boolean;
    // Aparece sin que el usuario lo pida, y se va si ya nadie espera.
    signal?: AbortSignal;
    children?: Snippet;
    // Otro detalle plegado, con los textos de su boton: ver y ocultar.
    details?: Snippet;
    detailsLabel?: [string, string];
    onconfirm?: () => void;
    onalternate?: () => void;
    oncancel: () => void;
  } = $props();

  const id = $props.id();
  let dialog = $state<HTMLDialogElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let confirmButton = $state<HTMLButtonElement>();
  let shown = $state<"" | "details" | "code">("");

  let restoreFocus: (() => void) | null = null;

  onMount(() => {
    let stop: (() => void) | undefined;
    void tick().then(() => {
      if (!dialog) return;
      restoreFocus = holdEditorFocus();
      dialog.showModal();
      const field = dialog.querySelector<HTMLInputElement>(".alert-form input");
      if (field) {
        field.focus();
        field.select();
      } else (enterConfirms && confirmButton ? confirmButton : cancelButton)?.focus();
      if (signal) stop = closeOnAbort(dialog, signal);
    });
    return () => stop?.();
  });

  const typing = (node: HTMLElement) => (signal ? ignoresTyping(node) : undefined);

  // La respuesta se entrega en el evento close, que llega cuando termino la
  // animacion de salida (dialogMotion.ts): el padre desmonta el componente
  // recien ahi, sin cortar la animacion.
  let answer: "confirm" | "alternate" | "cancel" = "cancel";
  let answered = false;

  function respond(next: typeof answer) {
    if (answered || (next === "cancel" ? locked : busy || !ready)) return;
    if (next === "confirm" && stay) return onconfirm?.();
    answered = true;
    answer = next;
    dialog?.close();
  }

  $effect(() => {
    if (dismiss) dialog?.close();
  });

  function onClosed() {
    restoreFocus?.();
    if (answer === "confirm") onconfirm?.();
    else if (answer === "alternate") onalternate?.();
    else oncancel();
  }

  // Un reintento que choca con lo mismo se nota: el error se sacude.
  let falls = $state(0);
  let worked = false;
  $effect(() => {
    const now = busy;
    if (worked && !now && untrack(() => error)) falls += 1;
    worked = now;
  });

  const toggle = (next: "details" | "code") => (shown = shown === next ? "" : next);
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  class="alert-dialog {tone} {name}"
  class:wide={shown === "details"}
  tabindex="-1"
  aria-labelledby="{id}-title"
  aria-describedby={message ? `${id}-message` : undefined}
  bind:this={dialog}
  use:typing
  onkeydowncapture={(event) => {
    if (blocksHeldEnter(event)) event.preventDefault();
  }}
  onkeydown={(event) => {
    if (!enterConfirms || !confirmsOnEnter(event)) return;
    event.preventDefault();
    respond("confirm");
  }}
  oncancel={(event) => {
    event.preventDefault();
    respond("cancel");
  }}
  onclose={onClosed}
>
  <div class="alert-body">
    <span class="alert-icon" aria-hidden="true"><Icon size={16} strokeWidth={ICON_STROKE_STRONG} /></span>
    <div class="alert-text">
      <h2 id="{id}-title">{title}</h2>
      {#if message}<p id="{id}-message" class="selectable">{message}</p>{/if}
      {#if children}<div class="alert-form">{@render children()}</div>{/if}
      {#if error}
        {#key falls}<p class="alert-error selectable" class:nudge={falls > 1} role="alert">{error}</p>{/key}
      {/if}
      {#if profile || place}
        <div class="alert-place">
          <span use:tooltip={profile && !place ? `${profile.host}:${profile.port}${profile.database ? ` / ${profile.database}` : ""}` : ""}>{place || profile?.name}</span>
          {#if profile?.environment}<EnvironmentBadge environment={profile.environment} />{/if}
        </div>
      {/if}
    </div>
  </div>
  {#if shown === "details" && details}
    <div id="{id}-details" class="alert-details" transition:unfold>{@render details()}</div>
  {:else if shown === "code" && statements.length > 0}
    <div id="{id}-code" class="alert-details" transition:unfold>
      <!-- Con foco, un SQL largo se recorre con el teclado. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <pre class="alert-code selectable" tabindex="0" aria-label="SQL">{#each statements as statement, index (index)}<code class:failed={index === failed}>{@html highlightSql(statement.trimEnd().replace(/;$/, "") + (statements.length > 1 ? ";" : ""))}</code>{/each}</pre>
    </div>
  {/if}
  <div class="alert-actions" data-dialog-actions>
    {#if details || statements.length > 0}
      <span class="alert-more">
        {#if details}
          <button type="button" aria-expanded={shown === "details"} aria-controls="{id}-details" onclick={() => toggle("details")}>{detailsLabel[shown === "details" ? 1 : 0]}</button>
        {/if}
        {#if statements.length > 0}
          <button type="button" aria-expanded={shown === "code"} aria-controls="{id}-code" onclick={() => toggle("code")}>{$t(shown === "code" ? "common.hideCode" : "common.showCode")}</button>
        {/if}
      </span>
    {/if}
    <button type="button" class="action-button secondary" bind:this={cancelButton} disabled={locked} onclick={() => respond("cancel")}>
      {cancelLabel ?? $t(confirmLabel ? "common.cancel" : "common.close")}
    </button>
    {#if alternateLabel}
      <button type="button" class="action-button danger-soft" onclick={() => respond("alternate")}>{alternateLabel}</button>
    {/if}
    {#if confirmLabel}
      <button
        type="button"
        class="action-button {destructive && !alternateLabel ? 'danger' : 'primary'}"
        disabled={!ready || busy}
        aria-busy={busy}
        bind:this={confirmButton}
        onclick={() => respond("confirm")}
      >
        {#if busy}<LoaderCircle size={14} class="spin" aria-hidden="true" />{/if}
        {confirmLabel}
      </button>
    {/if}
  </div>
</dialog>
