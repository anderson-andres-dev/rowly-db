<script lang="ts" generics="T extends string | number">
  import type { Component } from "svelte";
  import { glide } from "$lib/motion";

  // Elegir una entre pocas opciones, todas a la vista (styles/controls.css
  // .ui-segmented). Un solo Tab; las flechas mueven y eligen.
  let {
    value,
    options,
    label,
    onchange,
  }: {
    value: T;
    options: readonly { value: T; label: string; icon?: Component<{ size?: number }> }[];
    label: string;
    onchange: (value: T) => void;
  } = $props();

  function onKeydown(event: KeyboardEvent & { currentTarget: HTMLElement }) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const at = options.findIndex((option) => option.value === value);
    const next = (at + step + options.length) % options.length;
    onchange(options[next].value);
    event.currentTarget.querySelectorAll<HTMLElement>("button")[next]?.focus();
  }
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div class="ui-segmented" role="radiogroup" aria-label={label} use:glide={'[aria-checked="true"]'} onkeydown={onKeydown}>
  {#each options as option, index (option.value)}
    {@const Icon = option.icon}
    <button
      type="button"
      role="radio"
      aria-checked={option.value === value}
      tabindex={option.value === value || (index === 0 && !options.some((other) => other.value === value)) ? 0 : -1}
      onclick={() => onchange(option.value)}
    >
      {#if Icon}<Icon size={14} />{/if}
      {option.label}
    </button>
  {/each}
</div>
