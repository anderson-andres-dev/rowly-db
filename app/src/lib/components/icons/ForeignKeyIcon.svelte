<script lang="ts">
  import ObjectIcon from "./ObjectIcon.svelte";

  let { size, class: className }: { size?: number; class?: string } = $props();
</script>

<ObjectIcon kind="foreignKey" {size} class={className} />
