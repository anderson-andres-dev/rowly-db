<script lang="ts">
  import { shortcuts } from "$lib/stores/shortcuts";
  import { ChevronDown } from "@lucide/svelte";
  import { untrack } from "svelte";
  import { backendText } from "$lib/backend";
  import Button from "$lib/components/Button.svelte";
  import SpaceLogos from "$lib/components/SpaceLogos.svelte";
  import { locale, t } from "$lib/i18n";
  import { spaceConnections } from "$lib/stores/connection";
  import { declineSave, finder, savePrompt, switcher } from "$lib/stores/connectionFlow";
  import { connectionProfiles } from "$lib/stores/connectionProfiles";
  import { notifyError } from "$lib/stores/notifications";
  import { proposedName, saveWindowAsSpace, spaces, windowSpace } from "$lib/stores/spaces";
  import { tooltip } from "$lib/tooltip";
  import { runCommand } from "$lib/workspace/commands";

  // Que esta abierto, en la barra: abre el selector para cambiar. Debajo sale
  // la pregunta de guardar como espacio lo que se reunio sin nombre.
  const LISTED = 3;

  const members = $derived(
    $spaceConnections.flatMap(({ profileId }) => $connectionProfiles.find((profile) => profile.id === profileId) ?? []),
  );
  const own = $derived($connectionProfiles.find((profile) => profile.id === $windowSpace));
  const name = $derived(own?.name ?? $spaces.find((space) => space.id === $windowSpace)?.name ?? "");
  const extra = $derived(own ? members.length - 1 : 0);
  const proposal = $derived(proposedName(members.map((profile) => profile.name), $locale, (count) => $t("connections.spaces.more", { count })));

  let anchor = $state<HTMLElement>();
  let popover = $state<HTMLFormElement>();
  let input = $state<HTMLInputElement>();
  let typed = $state("");
  let saving = $state(false);
  let previous: HTMLElement | null = null;

  $effect(() => {
    if (!$savePrompt) return;
    untrack(() => {
      typed = "";
      previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    });
    // Con un dialogo encima, el foco es suyo.
    if (!document.querySelector("dialog[open]")) input?.focus();
  });

  function leave(done: () => void) {
    const inside = popover?.contains(document.activeElement);
    done();
    if (inside && previous?.isConnected) previous.focus({ preventScroll: true });
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    saving = true;
    try {
      await saveWindowAsSpace(typed.trim() || proposal);
      leave(() => savePrompt.set(false));
    } catch (error) {
      notifyError(backendText(error));
    } finally {
      saving = false;
    }
  }

  // Seguir trabajando es no querer guardarlo ahora.
  function onOutside(event: PointerEvent) {
    if (!$savePrompt || saving || anchor?.contains(event.target as Node)) return;
    if (!document.querySelector("dialog[open]")) declineSave();
  }
</script>

<svelte:window onpointerdowncapture={onOutside} />

<span class="anchor" bind:this={anchor}>
  <button
    type="button"
    class="space-switcher"
    bind:this={$switcher}
    aria-haspopup="dialog"
    aria-expanded={$finder?.mode === "switch"}
    use:tooltip={{ label: $t("connections.finder.switch"), shortcut: $shortcuts.find((shortcut) => shortcut.id === "switch-connection")?.keys }}
    onclick={() => ($finder ? finder.set(null) : void runCommand("open-recent", null))}
  >
    <SpaceLogos profiles={members} size={20} />
    <span class="space-name">{name}</span>
    {#if extra > 0}<span class="extra">+{extra}</span>{/if}
    <ChevronDown size={12} aria-hidden="true" />
  </button>

  {#if $savePrompt}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <form
      bind:this={popover}
      class="ui-menu save"
      aria-labelledby="save-space-title"
      onsubmit={save}
      onkeydown={(event) => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        leave(declineSave);
      }}
    >
      <strong id="save-space-title">{$t("connections.spaces.savePrompt")}</strong>
      <ul>
        {#each members.slice(0, LISTED) as profile (profile.id)}
          <li><SpaceLogos profiles={[profile]} size={20} /><span>{profile.name}</span></li>
        {/each}
        {#if members.length > LISTED}<li class="rest">{$t("connections.spaces.andMore", { count: members.length - LISTED })}</li>{/if}
      </ul>
      <div class="ui-field">
        <input bind:this={input} bind:value={typed} type="text" maxlength="80" placeholder={proposal} aria-label={$t("connections.spaces.name")} autocomplete="off" spellcheck="false" />
      </div>
      <footer>
        <Button type="button" variant="secondary" disabled={saving} onclick={() => leave(declineSave)}>{$t("connections.spaces.notNow")}</Button>
        <Button type="submit" variant="primary" disabled={saving}>{$t("connections.form.save")}</Button>
      </footer>
    </form>
  {/if}
</span>

<style>
  .anchor {
    display: inline-flex;
    min-width: 0;
  }

  .space-switcher {
    display: inline-flex;
    min-width: 0;
    max-width: 17rem;
    height: 1.75rem;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color var(--duration-fast) ease;
  }

  .space-switcher:hover,
  .space-switcher[aria-expanded="true"] {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
  }

  .space-switcher:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .space-name,
  li > span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .extra,
  .rest {
    color: var(--text-secondary);
    font-weight: 400;
  }

  .save {
    position: absolute;
    z-index: 900;
    top: calc(100% + var(--space-1));
    left: 0;
    width: 20rem;
    gap: var(--space-3);
    padding: var(--space-4);
  }

  ul {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-2);
  }

  footer {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
