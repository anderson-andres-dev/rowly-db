<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { ChevronDown, Ellipsis, FolderOpen, KeyRound, Plus, Server, Settings2, Trash2, UserRound, Waypoints } from "@lucide/svelte";
  import { homeDir, join } from "@tauri-apps/api/path";
  import { open as pickPath } from "@tauri-apps/plugin-dialog";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import Field from "$lib/components/Field.svelte";
  import { parseSshAddress } from "$lib/connections/sshAddress";
  import type { TunnelDrafts } from "$lib/connections/tunnelDrafts.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { locale, t } from "$lib/i18n";
  import { glide, unfold } from "$lib/motion";
  import { radioKeys } from "$lib/radioKeys";
  import { HOST_KEY_POLICIES, SSH_ACCESS, sshConfigHosts, tunnelName, type HostKeyPolicy, type SshConfigHost } from "$lib/stores/sshTunnels";
  import { tooltip } from "$lib/tooltip";

  // La pestaña «Túnel SSH» del formulario de conexion: cual se usa, si se usa
  // alguno, y sus datos. Comparte la rejilla de la otra (ConnectionForm.svelte).
  let {
    tunnels,
    policies,
    attempted,
    busy,
    children,
  }: {
    tunnels: TunnelDrafts;
    policies: { value: string; label: string }[];
    // Ya se intento conectar: lo que falta se señala.
    attempted: boolean;
    busy: boolean;
    children?: Snippet;
  } = $props();

  const current = $derived(tunnels.current);
  const off = $derived(busy || !tunnels.on);
  const title = $derived(tunnelName(current) || $t("connections.tunnel.new"));

  let picker = $state<HTMLButtonElement>();
  let toggle = $state<HTMLButtonElement>();
  let menu = $state<{ kind: "pick" | "more"; x: number; y: number } | null>(null);
  let hosts = $state<SshConfigHost[]>([]);
  let advanced = $state(false);
  let renaming = $state<string | null>(null);
  let removing = $state(false);

  void sshConfigHosts().then((found) => (hosts = found));

  $effect(() => {
    tunnels.route;
    void tunnels.hydrate();
  });

  async function focusServer() {
    await tick();
    document.getElementById("ssh-server")?.focus();
  }

  function turn() {
    tunnels.on = !tunnels.on;
    if (tunnels.on && !current.host) void focusServer();
  }

  function openMenu(kind: "pick" | "more", button: HTMLElement) {
    const box = button.getBoundingClientRect();
    menu = { kind, x: kind === "pick" ? box.left : box.right, y: box.bottom + 4 };
  }

  const pickItems = $derived<ContextMenuItem[]>([
    ...tunnels.named.map((tunnel) => ({
      label: tunnelName(tunnel),
      detail: tunnel.name && tunnel.name !== tunnel.host ? tunnel.host : undefined,
      checked: tunnel.id === current.id,
      action: () => void (tunnels.selected = tunnel.id),
    })),
    {
      label: $t("connections.tunnel.new"),
      icon: Plus,
      separatorBefore: tunnels.named.length > 0,
      action: () => {
        tunnels.create();
        void focusServer();
      },
    },
    ...hosts.map((host, index) => ({
      section: index === 0 ? $t("connections.tunnel.fromConfig") : undefined,
      label: host.alias,
      detail: host.host === host.alias ? undefined : host.host,
      action: () => tunnels.take(host),
    })),
  ]);

  const moreItems = $derived<ContextMenuItem[]>([
    { label: $t("connections.tunnel.rename"), shortcut: "F2", disabled: tunnels.blank, action: rename },
    { label: $t("connections.tunnel.duplicate"), shortcut: "Ctrl+D", disabled: tunnels.blank, action: duplicate },
    { label: $t("connections.tunnel.delete"), icon: Trash2, shortcut: $t("actions.deleteKey"), separatorBefore: true, danger: true, disabled: tunnels.blank, action: remove },
  ]);

  async function rename() {
    renaming = tunnelName(current);
    await tick();
    const field = document.getElementById("ssh-name") as HTMLInputElement | null;
    field?.focus();
    field?.select();
  }

  function endRename(keep: boolean) {
    if (renaming === null) return;
    if (keep && renaming.trim()) current.name = renaming.trim();
    renaming = null;
    void tick().then(() => picker?.focus());
  }

  function duplicate() {
    tunnels.duplicate($t("connections.tunnel.copyName", { name: tunnelName(current) }));
    void rename();
  }

  function remove() {
    if (tunnels.users.length > 0) removing = true;
    else confirmRemove();
  }

  function confirmRemove() {
    removing = false;
    tunnels.remove();
    void tick().then(() => (tunnels.on ? picker : toggle)?.focus());
  }

  function pickerKeys(event: KeyboardEvent) {
    if (event.key === "ArrowDown" && !event.altKey) openMenu("pick", event.currentTarget as HTMLElement);
    else if (tunnels.blank) return;
    else if (event.key === "F2") void rename();
    else if (event.key === "Delete") remove();
    else if (event.ctrlKey && event.key.toLowerCase() === "d") duplicate();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // «ana@host:2222» o la orden ssh entera se reparten en sus campos.
  function distribute() {
    const address = parseSshAddress(current.host);
    if (address) tunnels.fill(address);
  }

  async function chooseKey() {
    const defaultPath = current.keyPath.trim() || "~/.ssh";
    const start = defaultPath.startsWith("~") ? await join(await homeDir(), defaultPath.slice(1)) : defaultPath;
    const picked = await pickPath({ title: $t("connections.tunnel.chooseFile"), multiple: false, directory: false, defaultPath: start });
    if (picked) current.keyPath = picked;
  }

  const users = $derived(removing ? tunnels.users : []);
  const userNames = $derived(new Intl.ListFormat($locale, { type: "conjunction" }).format(users));
</script>

<div class="section tunnel" class:off={!tunnels.on} id="tunnel-panel" role="tabpanel" aria-labelledby="tunnel-tab">
  <div class="block">
    <div class="ssl-row">
      <span class="row-label" id="use-tunnel-label"><Waypoints size={14} aria-hidden="true" />{$t("connections.tunnel.use")}</span>
      <div class="ssl-controls">
        <button class="ui-switch" type="button" role="switch" aria-checked={tunnels.on} aria-labelledby="use-tunnel-label" disabled={busy} bind:this={toggle} onclick={turn}>
          <span></span>
        </button>
        {#if renaming !== null}
          <input
            id="ssh-name"
            class="ui-field name"
            aria-label={$t("connections.tunnel.name")}
            autocomplete="off"
            spellcheck="false"
            bind:value={renaming}
            onblur={() => endRename(true)}
            onkeydown={(event) => {
              if (event.key !== "Enter" && event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              endRename(event.key === "Enter");
            }}
          />
        {:else}
          <button
            type="button"
            class="ui-field picker"
            aria-haspopup="menu"
            aria-expanded={menu?.kind === "pick"}
            aria-label={`${$t("connections.tunnel.pick")}: ${title}`}
            disabled={off}
            bind:this={picker}
            onclick={(event) => openMenu("pick", event.currentTarget)}
            onkeydown={pickerKeys}
          >
            <span>{title}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        {/if}
        <button
          type="button"
          class="ui-icon-button"
          aria-haspopup="menu"
          aria-expanded={menu?.kind === "more"}
          aria-label={$t("connections.tunnel.actions")}
          use:tooltip={$t("connections.tunnel.actions")}
          disabled={off}
          onclick={(event) => openMenu("more", event.currentTarget)}
        >
          <Ellipsis size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  </div>

  <div class="data">
    <div class="block">
      <div class="pair">
        <Field
          label={$t("connections.tunnel.server")}
          icon={Server}
          id="ssh-server"
          name="ssh-server"
          bind:value={() => current.host, (host) => tunnels.setHost(String(host))}
          onchange={distribute}
          placeholder={$t("connections.tunnel.serverExample")}
          error={attempted && tunnels.on && !current.host.trim() ? $t("connections.tunnel.error.host") : undefined}
          autocomplete="off"
          orientation="horizontal"
          disabled={off}
        />
        <Field
          label={$t("connections.form.port")}
          id="ssh-port"
          name="ssh-port"
          type="number"
          bind:value={() => current.port, (port) => (current.port = port as number)}
          error={attempted && tunnels.on && !tunnels.validPort ? $t("connections.form.error.port") : undefined}
          min={1}
          max={65535}
          orientation="compact"
          disabled={off}
        />
      </div>
      <Field label={$t("connections.form.username")} icon={UserRound} id="ssh-user" name="ssh-user" bind:value={current.username} autocomplete="off" orientation="horizontal" disabled={off} />
    </div>

    <div class="block">
      <div class="environment-row">
        <span class="row-label" id="ssh-access-label"><KeyRound size={14} aria-hidden="true" />{$t("connections.tunnel.access")}</span>
        <div class="ui-segmented environment-options" use:glide={'[aria-checked="true"]'} use:radioKeys role="radiogroup" aria-labelledby="ssh-access-label">
          {#each SSH_ACCESS as access (access)}
            <button
              type="button"
              class="environment-option"
              class:selected={current.access === access}
              role="radio"
              aria-checked={current.access === access}
              disabled={off}
              onclick={() => tunnels.setAccess(access)}
            >
              {$t(`connections.tunnel.access.${access}`)}
            </button>
          {/each}
        </div>
      </div>
      {#if current.access === "key"}
        <Field label={$t("connections.tunnel.file")} sub id="ssh-key" name="ssh-key" bind:value={current.keyPath} placeholder="~/.ssh/id_ed25519" autocomplete="off" orientation="horizontal" disabled={off}>
          {#snippet trailing()}
            <button type="button" class="ui-icon-button" aria-label={$t("connections.tunnel.chooseFile")} use:tooltip={$t("connections.tunnel.chooseFile")} disabled={off} onclick={() => void chooseKey()}>
              <FolderOpen size={16} aria-hidden="true" />
            </button>
          {/snippet}
        </Field>
      {/if}
      {#if current.access !== "agent"}
        <div class="pair">
          <Field
            label={$t(current.access === "key" ? "connections.tunnel.passphrase" : "connections.form.password")}
            sub
            id="ssh-secret"
            name="ssh-secret"
            type="password"
            bind:value={() => tunnels.typed[current.id] ?? "", (secret) => (tunnels.typed[current.id] = String(secret))}
            placeholder={tunnels.stored[current.id] ? $t("connections.form.passwordStored") : ""}
            autocomplete="new-password"
            orientation="horizontal"
            disabled={off}
          />
          <Field label={$t("connections.form.passwordPolicy")} id="ssh-secret-policy" type="select" bind:value={current.secretPolicy} options={policies} orientation="compact" disabled={off} />
        </div>
      {/if}
    </div>

    <div class="block">
      <button type="button" class="advanced" aria-expanded={advanced} aria-controls="ssh-advanced" disabled={off} onclick={() => (advanced = !advanced)}>
        <Settings2 size={14} aria-hidden="true" />
        {$t("connections.tunnel.advanced")}
        <ChevronDown size={14} class="ssl-chevron" aria-hidden="true" />
      </button>
      {#if advanced}
        <div class="block" id="ssh-advanced" transition:unfold>
          <Field
            label={$t("connections.tunnel.via")}
            sub
            id="ssh-via"
            type="select"
            bind:value={() => current.via ?? "", (via) => (current.via = String(via) || undefined)}
            options={[{ value: "", label: $t("connections.tunnel.viaNone") }, ...tunnels.through.map((tunnel) => ({ value: tunnel.id, label: tunnelName(tunnel) }))]}
            orientation="horizontal"
            disabled={off}
          />
          <Field
            label={$t("connections.tunnel.hostKey")}
            sub
            id="ssh-host-key"
            type="select"
            bind:value={() => current.hostKey, (policy) => (current.hostKey = policy as HostKeyPolicy)}
            options={HOST_KEY_POLICIES.map((policy) => ({ value: policy, label: $t(`connections.tunnel.hostKey.${policy}`) }))}
            orientation="horizontal"
            disabled={off}
          />
          <Field label={$t("connections.tunnel.keepAlive")} sub id="ssh-keep-alive" type="number" min={0} max={3600} bind:value={current.keepAlive} orientation="horizontal" disabled={off}>
            {#snippet trailing()}<span class="ui-field-suffix unit">{$t("connections.tunnel.seconds")}</span>{/snippet}
          </Field>
          <Field
            label={$t("connections.tunnel.localPort")}
            sub
            id="ssh-local-port"
            type="number"
            min={1}
            max={65535}
            bind:value={() => tunnels.localPort, (port) => (tunnels.localPort = port ?? "")}
            placeholder={$t("connections.tunnel.automatic")}
            error={attempted && tunnels.port === null ? $t("connections.form.error.port") : undefined}
            orientation="horizontal"
            disabled={off}
          />
          <div class="ssl-row">
            <span class="row-label sub" id="ssh-config-label">{$t("connections.tunnel.sshConfig")}</span>
            <div class="ssl-controls">
              <button class="ui-switch" type="button" role="switch" aria-checked={current.useSshConfig} aria-labelledby="ssh-config-label" disabled={off} onclick={() => (current.useSshConfig = !current.useSshConfig)}>
                <span></span>
              </button>
              <span class="ssl-off">~/.ssh/config</span>
            </div>
          </div>
        </div>
      {/if}
    </div>
  </div>

  {@render children?.()}
</div>

{#if menu}
  <ContextMenu
    x={menu.x}
    y={menu.y}
    align={menu.kind === "pick" ? "start" : "end"}
    label={$t(menu.kind === "pick" ? "connections.tunnel.pick" : "connections.tunnel.actions")}
    items={menu.kind === "pick" ? pickItems : moreItems}
    onclose={() => (menu = null)}
  />
{/if}

{#if removing}
  <ConfirmDialog
    title={$t("connections.tunnel.remove.title", { name: tunnelName(current) })}
    message={$t(users.length === 1 ? "connections.tunnel.remove.one" : "connections.tunnel.remove.other", { names: userNames })}
    icon={Trash2}
    confirmLabel={$t("connections.tunnel.delete")}
    onconfirm={confirmRemove}
    oncancel={() => (removing = false)}
  />
{/if}

<style>
  .data {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: calc(var(--space-6) + var(--space-1));
    transition: opacity var(--duration-fast);
  }

  /* Apagado se sigue viendo que hay, sin dejar un hueco. */
  .off .data,
  .off .picker {
    opacity: 0.42;
  }

  .picker,
  .name {
    flex: 1;
    min-width: 0;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
  }

  .picker {
    justify-content: space-between;
    cursor: pointer;
  }

  .picker:disabled {
    cursor: default;
  }

  .picker span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .picker:focus-visible,
  .advanced:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .name:focus {
    border-color: var(--focus-ring);
    outline: none;
  }

  .ui-icon-button:disabled {
    opacity: 0.42;
    cursor: default;
  }

  .advanced {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: var(--space-2);
    padding: 2px 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }

  .advanced:disabled {
    cursor: default;
  }

  .advanced :global(svg) {
    color: var(--text-secondary);
  }

  .advanced :global(.ssl-chevron) {
    transition: transform var(--duration-fast);
  }

  .advanced[aria-expanded="true"] :global(.ssl-chevron) {
    transform: rotate(180deg);
  }

  .unit {
    padding-right: var(--space-2);
  }
</style>
