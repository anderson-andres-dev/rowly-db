<script lang="ts">
  import { FileCode, RotateCcw } from "@lucide/svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import { locale, t } from "$lib/i18n";
  import { someNames } from "$lib/objectActions/objectActions";
  import type { ObjectSource } from "$lib/objectSource/sourceTabs";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

  // Antes de cambiar un objeto: si se reemplaza o se recrea, y lo que eso
  // arrastra.
  let { source, statements, profile = null, oncancel, onconfirm }: {
    source: ObjectSource;
    statements: string[];
    profile?: ConnectionProfile | null;
    oncancel: () => void;
    onconfirm: () => void;
  } = $props();

  const object = $derived(source.object);
  const message = $derived.by(() => {
    if (source.recreated && source.grantsUnknown) return $t("source.grantsUnknown");
    if (object.kind === "materializedView") return $t("source.recomputes");
    const { dependents } = source;
    if (dependents.length > 0) return $t(dependents.length === 1 ? "actions.usedByOne" : "actions.usedByOther", { names: someNames(dependents, $t, $locale) });
    return object.kind === "trigger" ? $t("source.belongs", { table: object.table }) : "";
  });
</script>

<ConfirmDialog
  name="source-review"
  tone={source.recreated ? "danger" : "warning"}
  icon={source.recreated ? RotateCcw : FileCode}
  title={$t(`source.${source.recreated ? "recreateAsk" : "replace"}.${object.kind}`, { name: object.name })}
  {message}
  {profile}
  {statements}
  destructive={source.recreated || profile?.environment === "production"}
  confirmLabel={$t(source.recreated ? "source.doRecreate" : "source.doReplace")}
  {onconfirm}
  {oncancel}
/>
