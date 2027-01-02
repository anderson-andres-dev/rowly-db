<script lang="ts">
  import { Eraser, Pencil, Trash2, TriangleAlert } from "@lucide/svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import { locale, t } from "$lib/i18n";
  import type { DestructiveStatement, StatementSubject } from "$lib/types";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { guardText } from "$lib/workspace/guardText";

  // Una confirmacion por ejecucion, sea una sentencia o un script.
  let { confirmations, subject = null, statements, schema = null, profile = null, oncancel, onconfirm }: {
    // Por sentencia, lo que hizo falta confirmar; y a que toca si es una sola.
    confirmations: readonly (DestructiveStatement | null)[];
    subject?: StatementSubject | null;
    statements: string[];
    // El schema de la conexion: el que no hace falta nombrar.
    schema?: string | null;
    profile?: ConnectionProfile | null;
    oncancel: () => void;
    onconfirm: () => void;
  } = $props();

  const text = $derived(guardText({ statements: confirmations, subject, schema }, $t, $locale));
  const icon = $derived.by(() => {
    const [statement] = confirmations;
    if (confirmations.length > 1 || !subject || !statement) return TriangleAlert;
    if (statement === "truncate") return Eraser;
    if (statement.startsWith("drop") || subject.action === "drop") return Trash2;
    return statement === "writeInProduction" ? Pencil : TriangleAlert;
  });
</script>

<ConfirmDialog
  name="execution-guard"
  tone={text.loses ? "danger" : "warning"}
  {icon}
  title={text.title}
  message={text.message}
  {profile}
  {statements}
  destructive
  confirmLabel={text.confirm}
  {onconfirm}
  {oncancel}
/>
