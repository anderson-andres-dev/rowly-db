<script lang="ts">
  import { onMount } from "svelte";
  import { Eraser, FileCode, Pencil, Plus, Trash2, TriangleAlert } from "@lucide/svelte";
  import { AGENT_CALLED } from "$lib/agent/bridge";
  import type { WriteAnswer, WritePrompt } from "$lib/agent/prompts";
  import { writeText } from "$lib/agent/writeText";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import { numberFormat, t } from "$lib/i18n";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

  // El agente quiere algo que se pregunta siempre: eliminar, o modificar
  // produccion. El ticket y su plazo son de Rust: el reloj de aqui solo lo
  // cuenta, y aprobar tarde no ejecuta nada.
  let { prompt, profile }: { prompt: WritePrompt; profile: ConnectionProfile | null } = $props();

  // La pregunta de este dialogo, fija: puede llegar otra mientras se cierra, y
  // su cierre no debe llevarsela.
  // svelte-ignore state_referenced_locally
  const { agent, request, signal, answer, done } = prompt;

  let expired = $state(false);
  onMount(() => {
    const timer = setTimeout(() => (expired = true), request.expiresInMs);
    return () => clearTimeout(timer);
  });

  const name = AGENT_CALLED[agent];
  const text = $derived(writeText(name, request, $t, (value) => $numberFormat.format(value)));
  const ICONS = {
    insert: Plus,
    createTable: Plus,
    addColumn: Plus,
    update: Pencil,
    alterTable: Pencil,
    delete: Trash2,
    dropTable: Trash2,
    dropColumn: Trash2,
    drop: Trash2,
    truncate: Eraser,
    other: FileCode,
  };
  const loses = $derived(request.statement !== "writeInProduction" || request.subject.action === "delete" || request.subject.action === "drop");

  function respond(decision: WriteAnswer["decision"]) {
    answer({ decision });
    done();
  }
</script>

<!-- El foco no puede quedar en un boton que cambio de significado. -->
{#key expired}
  {#if expired}
    <ConfirmDialog
      name="agent-write"
      tone="warning"
      icon={TriangleAlert}
      title={$t("agent.write.expired", { agent: name })}
      cancelLabel={$t("common.close")}
      confirmLabel={$t("agent.write.renew")}
      {signal}
      onconfirm={() => respond("renew")}
      oncancel={() => respond("cancel")}
    />
  {:else}
    <ConfirmDialog
      name="agent-write"
      tone={loses ? "danger" : "warning"}
      icon={ICONS[request.subject.action]}
      title={text.title}
      message={text.message}
      {profile}
      statements={[request.sql]}
      destructive
      confirmLabel={$t("agent.allow")}
      {signal}
      onconfirm={() => respond("approve")}
      oncancel={() => respond("cancel")}
    />
  {/if}
{/key}
