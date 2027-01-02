<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { CopyPlus, Eraser, Pencil, Trash2, TriangleAlert } from "@lucide/svelte";
  import { backendText } from "$lib/backend";
  import Checkbox from "$lib/components/Checkbox.svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import { locale, numberFormat, t, type MessageKey } from "$lib/i18n";
  import { applyAction, copyName, reviewAction, someNames, type ActionKind, type ActionPlan, type ObjectAction, type ObjectTarget } from "$lib/objectActions/objectActions";
  import { notifyError } from "$lib/stores/notifications";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

  // Lo que se va a hacer con un objeto del arbol, y lo que eso arrastra.
  let { connection, profile = null, object, kind, to = "", unsaved = false, taken, reviewed = null, problem = "", onclose, onapplied }: {
    connection: number | null;
    profile?: ConnectionProfile | null;
    object: ObjectTarget;
    kind: ActionKind;
    // El nombre nuevo, al renombrar.
    to?: string;
    // Hay cambios sin guardar en sus filas.
    unsaved?: boolean;
    taken: ReadonlySet<string>;
    // Lo ya revisado y lo que fallo, si se llega aqui despues de intentarlo.
    reviewed?: ActionPlan | null;
    problem?: string;
    onclose: () => void;
    onapplied: (plan: ActionPlan, name: string, warning: string) => void;
  } = $props();

  let name = $state(untrack(() => (kind === "duplicate" ? copyName(object.name, $t("actions.copySuffix"), taken) : to)));
  let withRows = $state(true);
  // Mientras se revisa otra vez, se ve lo anterior.
  let plan = $state.raw<ActionPlan | null>(untrack(() => reviewed));
  let fresh = $state(untrack(() => reviewed !== null));
  let applying = $state(false);
  let failure = $state(untrack(() => problem));
  // Lo que fallo se puede volver a confirmar.
  let retry = $state(false);

  const production = $derived(profile?.environment === "production");
  const action = $derived.by((): ObjectAction => {
    if (kind === "rename") return { action: kind, to: name.trim() };
    if (kind === "duplicate") return { action: kind, to: name.trim(), rows: withRows };
    return { action: kind };
  });
  const repeated = $derived(kind === "duplicate" && taken.has(name.trim()));
  const named = $derived(kind !== "duplicate" || (name.trim() !== "" && !repeated));
  const locked = $derived((kind === "drop" || kind === "truncate") && (plan?.usedBy.length ?? 0) > 0);
  const ready = $derived(fresh && named && !locked && !applying && plan !== null);
  // No se puede, o se intento y no se pudo: solo queda enterarse.
  const failed = $derived(failure !== "" && kind !== "duplicate" && !retry);
  const blocked = $derived(locked || failed);
  const LOOK = {
    rename: { icon: Pencil, tone: "warning" },
    duplicate: { icon: CopyPlus, tone: "accent" },
    truncate: { icon: Eraser, tone: "danger" },
    drop: { icon: Trash2, tone: "danger" },
  } as const;

  const about = $derived.by((): MessageKey => {
    const way = failed ? "failed" : locked ? "cannot" : "ask";
    if (kind === "drop") return `actions.${way}.drop.${object.kind}`;
    if (kind === "truncate") return `actions.${way}.truncate.table`;
    if (kind === "rename") return failed ? "actions.failed.rename" : "actions.ask.rename";
    return "actions.ask.duplicate";
  });
  const title = $derived($t(about, { name: object.name, to: name }));

  const count = $derived(plan && plan.rows !== null ? `${plan.precision === "estimated" ? "~" : ""}${$numberFormat.format(plan.rows)}` : "");
  const rowsLabel = $derived(count && plan?.precision !== "atLeast" ? $t(plan?.rows === 1 ? "actions.withRow" : "actions.withRows", { count }) : $t("actions.withAllRows"));
  const naming = (one: MessageKey, other: MessageKey, names: string[]) => $t(names.length === 1 ? one : other, { names: someNames(names, $t, $locale) });
  const message = $derived.by(() => {
    if (failed) return failure;
    if (!plan) return "";
    if (locked) return naming("actions.usedByOne", "actions.usedByOther", plan.usedBy);
    const parts: string[] = [];
    if (count && (kind === "drop" || kind === "truncate")) {
      parts.push(plan.rows === 0 ? $t("actions.empty") : $t(plan.precision === "atLeast" ? "actions.losesMany" : plan.rows === 1 ? "actions.losesRow" : "actions.losesRows", { count }));
    }
    if (plan.includes.length > 0) parts.push($t("actions.includes", { names: someNames(plan.includes, $t, $locale) }));
    if (plan.breaks.length > 0) parts.push(naming("actions.breaksOne", "actions.breaksOther", plan.breaks));
    if (unsaved) parts.push($t("connections.remove.pending"));
    return parts.join(" ");
  });

  // Lo ultimo que se pidio manda: una respuesta vieja no pisa a la nueva.
  let asked = 0;
  async function review(next: ObjectAction) {
    const mine = ++asked;
    try {
      const answer = await reviewAction(connection, object, next);
      if (mine !== asked) return;
      plan = answer;
      fresh = true;
    } catch (error) {
      if (mine === asked) failure = backendText(error);
    }
  }

  let first = true;
  $effect(() => {
    const next = action;
    const write = named;
    return untrack(() => {
      const opening = first;
      first = false;
      if (opening && fresh) return;
      fresh = false;
      asked++;
      failure = "";
      if (!write) return;
      if (opening) return void review(next);
      // Mientras se escribe el nombre no se pregunta con cada letra.
      const timer = setTimeout(() => void review(next), 200);
      return () => clearTimeout(timer);
    });
  });

  let open = true;
  let dismiss = $state(false);
  // Si la respuesta tarda, el dialogo no la espera.
  let waited = $state(false);
  onMount(() => {
    const timer = setTimeout(() => (waited = true), 300);
    return () => {
      clearTimeout(timer);
      open = false;
    };
  });

  // Lo aplicado se cuenta cuando el dialogo termino de cerrarse.
  let result: (() => void) | null = null;

  async function apply() {
    if (!ready || !plan) return;
    applying = true;
    failure = "";
    retry = false;
    // Una copia grande tarda: el dialogo se puede cerrar, y entonces avisa al
    // terminar.
    const [done, label, sent, running] = [onapplied, action.action === "rename" || action.action === "duplicate" ? action.to : object.name, plan, action];
    const fail = (message: string) => {
      if (!open) return notifyError(message);
      failure = message;
    };
    try {
      const outcome = await applyAction(connection, object, running, sent.statements);
      if (outcome.status === "applied") {
        const finish = () => done(sent, label, outcome.warning === null ? "" : backendText(outcome.warning));
        if (!open) return finish();
        result = finish;
        dismiss = true;
      } else if (outcome.status === "changed") {
        plan = outcome.plan;
        retry = true;
        fail($t("actions.changed"));
      } else fail(outcome.unsure ? $t("actions.unsure") : backendText(outcome.message));
    } catch (error) {
      fail(backendText(error));
    } finally {
      applying = false;
    }
  }
</script>

{#if plan || failure || waited || kind === "duplicate"}
  <ConfirmDialog
    name="object-action"
    {title}
    {message}
    error={failed ? "" : failure}
    tone={blocked ? "danger" : LOOK[kind].tone}
    icon={blocked ? TriangleAlert : LOOK[kind].icon}
    {profile}
    statements={blocked ? [] : (plan?.statements ?? [])}
    confirmLabel={blocked ? "" : $t(`actions.${kind}`)}
    cancelLabel={applying ? $t("common.close") : undefined}
    destructive={LOOK[kind].tone === "danger" || production}
    {ready}
    busy={applying}
    stay
    {dismiss}
    onconfirm={() => void apply()}
    oncancel={() => {
      open = false;
      onclose();
      result?.();
    }}
    children={kind === "duplicate" ? form : undefined}
  />
  {/if}

{#snippet form()}
  <div class="copy">
  <label>
    {$t("actions.newName")}
    <span class="ui-field">
      <input
        type="text"
        bind:value={name}
        aria-invalid={repeated}
        autocomplete="off"
        spellcheck="false"
        disabled={applying}
        onkeydown={(event) => {
          if (event.key !== "Enter" || event.isComposing || production) return;
          event.preventDefault();
          void apply();
        }}
      />
    </span>
  </label>
  {#if repeated}<p class="alert-error" role="alert">{$t("actions.taken")}</p>{/if}
  </div>
  <fieldset class="plain" disabled={applying}>
    <Checkbox bind:checked={withRows} label={rowsLabel} />
  </fieldset>
{/snippet}

<style>
  .copy label {
    display: grid;
    gap: 0.375rem;
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .copy .ui-field:has([aria-invalid="true"]) {
    border-color: var(--danger);
  }

  .plain {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
</style>
