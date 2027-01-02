<script lang="ts">
  import { Pencil, Send } from "@lucide/svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import type { PermissionPrompt } from "$lib/agent/prompts";
  import { t } from "$lib/i18n";

  // Un permiso para todos los agentes, que se pide una sola vez. Se quita en
  // Ajustes.
  let { prompt }: { prompt: PermissionPrompt } = $props();

  // La pregunta de este dialogo, fija: puede llegar otra mientras se cierra, y
  // su cierre no debe llevarsela.
  // svelte-ignore state_referenced_locally
  const { request, signal, answer, done } = prompt;

  function respond(allow: boolean) {
    answer({ allow });
    done();
  }
</script>

<ConfirmDialog
  name="agent-permission"
  tone="accent"
  icon={request.permission === "share" ? Send : Pencil}
  title={$t(`agent.permission.${request.permission}`)}
  message={$t("agent.permission.note")}
  confirmLabel={$t("agent.allow")}
  {signal}
  onconfirm={() => respond(true)}
  oncancel={() => respond(false)}
/>
