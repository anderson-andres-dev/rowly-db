// Un grupo de opciones es una sola parada de Tab; las flechas mueven y eligen,
// como en Segmented.svelte. Para los grupos con su propio diseño.
const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function radioKeys(group: HTMLElement) {
  const options = () => [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')];

  function sync() {
    const all = options();
    const stop = all.find((option) => option.getAttribute("aria-checked") === "true") ?? all[0];
    for (const option of all) option.tabIndex = option === stop ? 0 : -1;
  }

  function onKeydown(event: KeyboardEvent) {
    const step = STEPS[event.key];
    if (!step || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const all = options();
    const at = all.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = all[(at + step + all.length) % all.length];
    next.focus();
    if (next.getAttribute("aria-checked") !== "true") next.click();
  }

  sync();
  const watcher = new MutationObserver(sync);
  watcher.observe(group, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-checked", "disabled"] });
  group.addEventListener("keydown", onKeydown);
  return {
    destroy() {
      watcher.disconnect();
      group.removeEventListener("keydown", onKeydown);
    },
  };
}
