<script lang="ts">
  import WorkIcon from "./WorkIcon.svelte";

  let { size, class: className }: { size?: number; class?: string } = $props();
</script>

<WorkIcon kind="console" {size} class={className} />
