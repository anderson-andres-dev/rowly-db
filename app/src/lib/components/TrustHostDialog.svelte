<script lang="ts">
  import { FingerprintPattern } from "@lucide/svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import { trustRequest } from "$lib/connections/hostTrust";
  import { t } from "$lib/i18n";

  // La primera vez con un servidor SSH: su huella, para compararla.
</script>

{#if $trustRequest}
  {@const { key, answer } = $trustRequest}
  <ConfirmDialog
    title={$t("connections.trust.title", { host: key.host })}
    message={$t("connections.trust.message")}
    tone="accent"
    icon={FingerprintPattern}
    confirmLabel={$t("connections.trust.confirm")}
    onconfirm={() => answer(true)}
    oncancel={() => answer(false)}
  >
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre class="alert-code selectable" tabindex="0" aria-label={$t("connections.trust.fingerprint")}><code>{key.algorithm}
{key.fingerprint}</code></pre>
  </ConfirmDialog>
{/if}
