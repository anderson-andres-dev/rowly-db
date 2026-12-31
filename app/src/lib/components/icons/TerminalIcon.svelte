<script lang="ts">
  import WorkIcon from "./WorkIcon.svelte";

  let { size, class: className }: { size?: number; class?: string } = $props();
</script>

<WorkIcon kind="terminal" {size} class={className} />
