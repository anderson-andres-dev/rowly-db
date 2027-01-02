<script lang="ts" module>
  export interface SavedConnection {
    profile: ConnectionProfile;
    config: ConnectionConfig;
    tunnel: TunnelConfig | null;
  }
</script>

<script lang="ts">
  import TunnelForm from "$lib/components/TunnelForm.svelte";
  import { TunnelDrafts } from "$lib/connections/tunnelDrafts.svelte";
  import { testTunnel, type TunnelConfig } from "$lib/stores/sshTunnels";
  import { withTrust } from "$lib/connections/hostTrust";
  import { radioKeys } from "$lib/radioKeys";
  import { moveDialogActionFocus } from "$lib/dialogKeys";
  import { get } from "svelte/store";
  import { scrollFade } from "$lib/scrollFade";
  import { tick, untrack } from "svelte";
  import { engineFor } from "$lib/engines";
  import { tooltip } from "$lib/tooltip";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import { ArrowLeft, Check, ChevronDown, CircleCheck, Copy, Database, KeyRound, Layers, PlugZap, Server, ShieldCheck, Tag, TriangleAlert, UserRound, X, CircleX } from "@lucide/svelte";
  import { glide, unfold } from "$lib/motion";
  import Field from "$lib/components/Field.svelte";
  import Button from "$lib/components/Button.svelte";
  import ColorPicker from "$lib/components/ColorPicker.svelte";
  import EnginePicker from "$lib/components/EnginePicker.svelte";
  import { getDriver, type ConnectionDriver } from "$lib/connections";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import type { ConnectionUrl } from "$lib/connections/connectionUrl";
  import { summarizeError, summarizeReport, summarizeTunnel, summaryText, type TestSummary } from "$lib/connections/connectionTest";
  import { writeClipboard } from "$lib/clipboard";
  import { t, type MessageKey } from "$lib/i18n";
  import {
    connection,
    completeConnection,
    connect,
    testConnection,
    type ConnectionConfig,
  } from "$lib/stores/connection";
  import {
    CONNECTION_ENVIRONMENTS,
    createConnectionProfileId,
    saveConnectionProfile,
    type ConnectionEnvironment,
    type ConnectionProfile,
  } from "$lib/stores/connectionProfiles";
  import {
    loadConnectionPassword,
    saveConnectionPassword,
    type PasswordPolicy,
  } from "$lib/credentials";
  import type { ConnectionFailure, TestConnectionReport, TlsMode } from "$lib/types";
  import { explainConnectionFailure, isTunnelFailure, toConnectionFailure } from "$lib/connections/connectionErrors";

  // Un solo modal para todo: sin motor empieza por elegirlo, y luego es el
  // formulario.
  let {
    driver: initialDriver = null,
    url = null,
    profile = null,
    initialError = null,
    intent = "connect",
    onclose,
  }: {
    driver?: ConnectionDriver | null;
    // Una URL ya leida, con la que empieza lleno.
    url?: ConnectionUrl | null;
    profile?: ConnectionProfile | null;
    initialError?: ConnectionFailure | null;
    // "connect": guarda y conecta (o suma la conexion al espacio abierto).
    // "save": solo guarda, para el espacio que se esta armando.
    // "switch": comprueba que conecta y guarda; quien lo abrio cambia a ella.
    // "edit": guarda los cambios de una que ya existe.
    intent?: "connect" | "save" | "switch" | "edit";
    // La conexion guardada y con que se conecta (su contraseña puede no
    // guardarse), o null si se cancelo.
    onclose: (saved: SavedConnection | null) => void;
  } = $props();

  let driver = $state<ConnectionDriver | null>(untrack(() => profile?.driver ?? url?.driver ?? initialDriver));
  let picking = $state(untrack(() => driver === null));
  const driverDefinition = $derived(driver && getDriver(driver));
  let saved: SavedConnection | null = null;
  let dialogEl: HTMLDialogElement | undefined = $state();

  let profileId = $state("");
  let name = $state("");
  let color = $state<string | undefined>(undefined);
  let environment = $state<ConnectionEnvironment | undefined>(undefined);
  let host = $state("localhost");
  let port = $state(0);
  let username = $state("");
  // Solo lo que el usuario escribe. La contraseña ya guardada vive aparte
  // (storedPassword) y nunca se muestra, igual que en DataGrip: el campo
  // vacio con "guardada" en el placeholder significa "usar la guardada".
  let password = $state("");
  let storedPassword = $state<string | null>(null);
  let passwordPolicy = $state<PasswordPolicy>("forever");
  let database = $state("");
  let tlsMode = $state<TlsMode>("auto");
  let caCertificatePath = $state("");
  // El tunel SSH va en su pestaña (TunnelForm.svelte).
  const tunnels = untrack(() => new TunnelDrafts(profile));
  let tab = $state<"connection" | "tunnel">("connection");
  let initialized = $state(false);
  let attempted = $state(false);
  // Por que no conecto al comprobarla antes de cambiar; null, lo que diga
  // $connection.
  let failure = $state<ConnectionFailure | null>(null);
  let tunnelAttempted = $state(false);
  let testing = $state(false);
  let credentialLoading = $state(false);
  let saving = $state(false);
  // Errores crudos (del backend o del llavero); el texto que los rodea se
  // traduce al pintarlos, igual que los mensajes de validacion, que se
  // guardan como clave para que sigan el idioma activo.
  let credentialError = $state<string | null>(null);
  let persistenceError = $state<string | null>(null);
  // Resultado de la ultima prueba: el resumen se arma con `$t` para que
  // cambie de idioma sin volver a probar.
  let testResult = $state<
    | { kind: "report"; report: TestConnectionReport; tunnel: string | null; signature: string }
    | { kind: "tunnel"; host: string; ms: number; signature: string }
    | { kind: "error"; failure: ConnectionFailure; target: { host: string; port: number; database: string }; signature: string }
    | null
  >(null);
  // Los datos con los que se conecta: un resultado solo vale mientras no cambien.
  const targetSignature = $derived(
    JSON.stringify([driver, host, port, username, password, database, tlsMode, caCertificatePath, tunnels.config()]),
  );
  const testSummary = $derived<TestSummary | null>(
    testResult === null || testResult.signature !== targetSignature
      ? null
      : testResult.kind === "report"
        ? summarizeReport(testResult.report, $t, testResult.tunnel)
        : testResult.kind === "tunnel"
          ? summarizeTunnel(testResult.host, testResult.ms, $t)
          : summarizeError(testResult.failure, testResult.target, $t),
  );
  let testPopoverOpen = $state(false);
  let testArea = $state<HTMLElement>();
  let copied = $state<"test" | "url" | "detail" | null>(null);
  let errors = $state<{
    host?: MessageKey;
    port?: MessageKey;
    username?: MessageKey;
  }>({});

  const busy = $derived($connection.connecting || testing || credentialLoading || saving);
  const verifiesCertificate = $derived(tlsMode === "verifyCa" || tlsMode === "verifyIdentity");
  const hasStoredPassword = $derived(storedPassword !== null && storedPassword !== "");
  const effectivePassword = $derived(password !== "" ? password : (storedPassword ?? ""));
  const connectionUrl = $derived.by(() => {
    if (!driver || !driverDefinition) return "";
    const scheme = engineFor(driver).connectionUrl.scheme;
    const encodedUser = username.trim() ? `${encodeURIComponent(username.trim())}@` : "";
    const encodedDatabase = database.trim() ? `/${encodeURIComponent(database.trim())}` : "";
    // Mismo nombre de parametro y valores que usan los clientes oficiales de
    // cada motor (ssl-mode en MySQL, sslmode en libpq).
    const sslParam = tlsMode === "auto" ? "" : `?${engineFor(driver).connectionUrl.tlsParameter(tlsMode)}`;
    return `${scheme}://${encodedUser}${host.trim() || "localhost"}:${Number(port) || driverDefinition.defaultPort}${encodedDatabase}${sslParam}`;
  });
  const passwordPolicyOptions = $derived([
    { value: "never", label: $t("connections.form.policy.never") },
    { value: "restart", label: $t("connections.form.policy.restart") },
    { value: "forever", label: $t("connections.form.policy.forever") },
  ]);
  // SSL es un interruptor: encendido queda en Automatico (lo recomendado) y
  // solo quien despliega las opciones elige un modo mas estricto.
  const SSL_MODES = ["auto", "required", "verifyCa", "verifyIdentity"] as const satisfies TlsMode[];
  const sslEnabled = $derived(tlsMode !== "disabled");
  let sslExpanded = $state(false);

  function toggleSsl() {
    if (sslEnabled) {
      tlsMode = "disabled";
      sslExpanded = false;
    } else {
      tlsMode = "auto";
    }
  }

  $effect(() => {
    if (!initialized) {
      profileId = profile?.id ?? createConnectionProfileId();
      name = profile?.name ?? "";
      color = profile?.color;
      environment = profile?.environment;
      host = profile?.host ?? "localhost";
      port = profile?.port ?? driverDefinition?.defaultPort ?? 0;
      username = profile?.username ?? "";
      database = profile?.database ?? "";
      passwordPolicy = profile?.passwordPolicy ?? "forever";
      tlsMode = profile?.tlsMode ?? "auto";
      caCertificatePath = profile?.caCertificatePath ?? "";
      if (url) fillFrom(url);
      initialized = true;
      if (initialError) {
        attempted = true;
        if (isTunnelFailure(initialError)) tab = "tunnel";
      }
      baseline = untrack(() => formSnapshot());

      if (profile) void hydratePassword(profile.id, profile.passwordPolicy);
    }
  });

  function fillFrom(from: ConnectionUrl) {
    driver = from.driver;
    host = from.host;
    port = from.port ?? getDriver(from.driver).defaultPort;
    username = from.username;
    password = from.password;
    database = from.database;
    tlsMode = from.tlsMode;
  }

  function pasteUrl(from: ConnectionUrl) {
    fillFrom(from);
    picking = false;
  }

  // Cambiar de motor conserva lo escrito; el puerto, solo si no era el de
  // fabrica del anterior.
  function pickEngine(next: ConnectionDriver) {
    if (!driverDefinition || port === driverDefinition.defaultPort) port = getDriver(next).defaultPort;
    if (driver === null) baseline = untrack(() => formSnapshot());
    driver = next;
    picking = false;
  }

  // Un error de conexion deja de valer al cambiar los datos.
  let attemptedSignature: string | null = null;
  $effect(() => {
    const signature = targetSignature;
    if (attemptedSignature !== null && attemptedSignature !== signature) attempted = false;
    attemptedSignature = signature;
  });

  // Escape y el clic fuera preguntan antes de perder lo escrito.
  let baseline = "";
  let confirmingDiscard = $state(false);
  function formSnapshot(): string {
    return JSON.stringify([tunnels.snapshot(), name, color, environment, passwordPolicy, host, port, username, password, database, tlsMode, caCertificatePath]);
  }

  $effect(() => {
    if (dialogEl && !dialogEl.open) dialogEl.showModal();
  });

  // Al llegar al formulario, el foco va al Nombre; al que se abrio por faltarle
  // la contraseña, a ella. El de motores enfoca su buscador.
  const missingPassword = untrack(() => intent === "connect" && profile !== null && initialError === null);
  $effect(() => {
    if (dialogEl && !picking) untrack(() => void focusFirst());
  });

  async function focusFirst() {
    let field = missingPassword ? "#password" : "#connection-name";
    if (missingPassword && profile?.tunnelId) {
      await tunnels.hydrate();
      // La que falta es la del tunel.
      if (tunnels.current.access === "password" && !tunnels.secret(tunnels.current.id)) {
        tab = "tunnel";
        field = "#ssh-secret";
      }
    } else if (tab === "tunnel") field = "#ssh-server";
    await tick();
    dialogEl?.querySelector<HTMLInputElement>(field)?.focus();
  }

  function showTab(next: typeof tab, focus = false) {
    // Cada una prueba lo suyo: el resultado de la otra no va con su boton.
    if (next !== tab) testResult = null;
    tab = next;
    testPopoverOpen = false;
    if (focus) void tick().then(() => document.getElementById(`${next}-tab`)?.focus());
  }

  const otherTab = () => (tab === "connection" ? "tunnel" : "connection");

  function tabKeys(event: KeyboardEvent) {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    showTab(otherTab(), true);
  }

  // Como en las pestañas de la app, desde cualquier campo.
  function formKeys(event: KeyboardEvent) {
    if (!picking && !busy && event.ctrlKey && !event.altKey && !event.shiftKey && ["PageUp", "PageDown"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      showTab(otherTab(), true);
      return;
    }
    moveDialogActionFocus(event);
  }

  async function hydratePassword(id: string, policy: PasswordPolicy) {
    credentialLoading = true;
    credentialError = null;

    try {
      storedPassword = await loadConnectionPassword(id, policy);
    } catch (error) {
      credentialError = String(error);
    } finally {
      credentialLoading = false;
    }
  }

  // Lo que falta puede estar en la pestaña que no se ve.
  function ready(): ConnectionConfig | null {
    const config = validatedConfig();
    const validTunnel = tunnels.valid;
    tunnelAttempted = !validTunnel;
    if (!config && (tab === "connection" || validTunnel)) showTab("connection");
    else if (!validTunnel) showTab("tunnel");
    return validTunnel ? config : null;
  }

  function validatedConfig(): ConnectionConfig | null {
    const nextErrors: typeof errors = {};

    if (!host.trim()) nextErrors.host = "connections.form.error.host";
    if (!username.trim()) nextErrors.username = "connections.form.error.username";

    const portValue = Number(port);
    if (!Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
      nextErrors.port = "connections.form.error.port";
    }

    errors = nextErrors;
    if (Object.keys(nextErrors).length > 0) return null;

    return {
      host: host.trim(),
      port: portValue,
      database: database.trim(),
      username: username.trim(),
      password: effectivePassword,
      tlsMode,
      // Solo se envia si el modo la usa: una ruta vieja no debe romper una
      // conexion en Automatico.
      caCertificatePath: verifiesCertificate && caCertificatePath.trim() ? caCertificatePath.trim() : undefined,
    };
  }

  // En su pestaña se prueba solo el tunel, aunque la conexion este a medias.
  const testsTunnel = $derived(tab === "tunnel" && tunnels.on);

  async function handleTunnelTest() {
    tunnelAttempted = !tunnels.valid;
    const config = tunnels.config();
    if (!config || tunnelAttempted) return;
    const via = tunnels.host;
    await runTest(async (signature) => ({ kind: "tunnel", host: via, ms: await withTrust(() => testTunnel(config)), signature }));
  }

  async function handleTest() {
    if (testsTunnel) return handleTunnelTest();
    const config = ready();
    if (!config || !driver) return;
    const kind = driver;
    const via = tunnels.host || null;
    await runTest(async (signature) => ({
      kind: "report",
      report: await testConnection(kind, config, tunnels.config()),
      tunnel: via,
      signature,
    }));
  }

  async function runTest(run: (signature: string) => Promise<NonNullable<typeof testResult>>) {

    attempted = false;
    persistenceError = null;
    testing = true;
    testPopoverOpen = false;

    const signature = targetSignature;
    try {
      testResult = await run(signature);
      testPopoverOpen = true;
    } catch (error) {
      const failed = toConnectionFailure(error);
      // No confio en el servidor: ya lo sabe.
      if (isUntrusted(failed)) return;
      testResult = { kind: "error", signature, failure: failed, target: { host: host.trim(), port, database: database.trim() } };
      testPopoverOpen = true;
    } finally {
      testing = false;
    }
  }

  const isUntrusted = (failed: ConnectionFailure) => failed.kind === "sshHostKeyUnknown" && failed.hostKey !== undefined;

  // Lo del tunel se cuenta donde se arregla.
  function showFailure(failed: ConnectionFailure | null) {
    attempted = failed !== null && !isUntrusted(failed);
    if (attempted && failed) showTab(isTunnelFailure(failed) ? "tunnel" : "connection");
  }

  function targetOf(config: ConnectionConfig) {
    return { host: config.host, port: config.port, database: config.database };
  }

  async function handleSubmit() {
    const config = ready();
    if (!config || !driver) return;
    const tunnel = tunnels.config();
    persistenceError = null;
    testPopoverOpen = false;

    if (intent === "switch") {
      // Aun no se suelta nada de lo abierto: solo se comprueba.
      testing = true;
      try {
        await testConnection(driver, config, tunnel);
      } catch (error) {
        failure = toConnectionFailure(error);
        showFailure(failure);
        return;
      } finally {
        testing = false;
      }
    }

    // Con un espacio abierto, el formulario lo cierra el mismo: no cambia la
    // pantalla que lo haria.
    const adding = get(connection).connected;
    let tableCount: number | null = null;
    if (intent === "connect") {
      attempted = true;
      failure = null;
      tableCount = await connect(driver, config, environment === "production", profileId, tunnel);
      if (tableCount === null) {
        showFailure($connection.error);
        return;
      }
    }

    saving = true;
    try {
      await saveConnectionPassword(profileId, config.password, passwordPolicy);
      const through = await tunnels.save();
      const stored: ConnectionProfile = {
        // Lo que el formulario no muestra se conserva.
        ...profile,
        id: profileId,
        name: name.trim() || config.host,
        color,
        environment,
        driver,
        ...targetOf(config),
        username: config.username,
        passwordPolicy,
        tlsMode,
        caCertificatePath: config.caCertificatePath,
        ...through,
      };
      saveConnectionProfile(stored);
      saved = { profile: stored, config, tunnel };
      if (tableCount !== null) completeConnection(tableCount, profileId);
      if (intent !== "connect" || adding) dialogEl?.close();
    } catch (error) {
      persistenceError = String(error);
    } finally {
      saving = false;
    }
  }

  // Con los campos desplazados, el aviso quedaria fuera de la vista.
  const reveal = (node: HTMLElement) => node.scrollIntoView({ block: "nearest" });

  async function copy(text: string, what: "test" | "url" | "detail") {
    if (!(await writeClipboard(text))) return;
    copied = what;
    setTimeout(() => {
      if (copied === what) copied = null;
    }, 1500);
  }

  function requestClose() {
    if (busy) return;
    if (formSnapshot() !== baseline) confirmingDiscard = true;
    else dialogEl?.close();
  }

  function handleCancel(event: Event) {
    // Escape cierra primero el popover de la prueba, no el modal entero.
    if (testPopoverOpen) {
      event.preventDefault();
      testPopoverOpen = false;
      return;
    }
    // De elegir otro motor se vuelve al formulario, con lo escrito.
    if (picking && driver) {
      event.preventDefault();
      picking = false;
      return;
    }
    if (busy || formSnapshot() !== baseline) {
      event.preventDefault();
      requestClose();
    }
  }

  function handleDialogClick(event: MouseEvent) {
    if (event.target === dialogEl) {
      requestClose();
      return;
    }
    if (testPopoverOpen && testArea && !testArea.contains(event.target as Node)) {
      testPopoverOpen = false;
    }
  }
</script>

{#snippet feedback()}
    {#if credentialError}
      <div role="alert" class="feedback" use:reveal><span>{$t("connections.form.error.readPassword", { error: credentialError })}</span></div>
    {/if}

    {#if persistenceError}
      <div role="alert" class="feedback" use:reveal><span>{$t("connections.form.error.savePassword", { error: persistenceError })}</span></div>
    {/if}

    {#if attempted && (failure ?? $connection.error) && isTunnelFailure((failure ?? $connection.error)!) === (tab === "tunnel")}
      <!-- Titulo corto y el texto del servidor (connections/connectionErrors.ts). -->
      {@const explained = explainConnectionFailure(
        (failure ?? $connection.error)!,
        { host: host.trim(), port, database: database.trim() },
        $t,
      )}
      <div role="alert" class="feedback with-action" use:reveal>
        <div class="feedback-text">
          <strong>
            {explained.title ??
              $t("connections.form.error.connect", {
                host: host.trim() || $t("connections.form.error.theServer"),
                port,
              })}
          </strong>
          <span>{explained.detail}</span>
        </div>
        {#if explained.detail}
          <button
            type="button"
            class="icon-action"
            aria-label={$t("connections.form.copyDetail")}
            use:tooltip={copied === "detail" ? $t("connections.form.detailCopied") : $t("connections.form.copyDetail")}
            onclick={() => copy(explained.detail, "detail")}
          >
            {#if copied === "detail"}
              <Check size={14} aria-hidden="true" />
            {:else}
              <Copy size={14} aria-hidden="true" />
            {/if}
          </button>
        {/if}
      </div>
    {/if}
{/snippet}

<dialog
  bind:this={dialogEl}
  class="ui-frame"
  aria-labelledby="connection-dialog-title"
  onkeydown={formKeys}
  onclose={() => onclose(saved)}
  oncancel={handleCancel}
  onclick={handleDialogClick}
>
  {#if picking}
    <EnginePicker onpick={pickEngine} onurl={pasteUrl} />
  {:else}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      handleSubmit();
    }}
  >
    <div class="tabs" role="tablist" aria-label={$t("connections.form.tabs")}>
      {#each ["connection", "tunnel"] as const as name (name)}
        <button
          type="button"
          class="result-tab"
          class:active={tab === name}
          role="tab"
          id="{name}-tab"
          aria-selected={tab === name}
          aria-controls="{name}-panel"
          tabindex={tab === name ? 0 : -1}
          onclick={() => showTab(name)}
          onkeydown={tabKeys}
        >
          {$t(name === "connection" ? "connections.form.tab" : "connections.form.tunnel")}
        </button>
      {/each}
    </div>
    <div class="form-body" use:scrollFade>
      {#if tab === "tunnel"}
        <TunnelForm {tunnels} policies={passwordPolicyOptions} attempted={tunnelAttempted} {busy}>{@render feedback()}</TunnelForm>
      {:else}
      <div class="section" id="connection-panel" role="tabpanel" aria-labelledby="connection-tab">
        <div class="block">
          <Field
            label={$t("connections.form.name")}
            icon={Tag}
            id="connection-name"
            name="connection-name"
            bind:value={name}
            placeholder={host.trim()}
            autocomplete="off"
            orientation="horizontal"
            disabled={busy}
          />

        <!-- Un clic elige el entorno; otro clic sobre el elegido lo quita. -->
        <div class="pair">
        <div class="environment-row">
          <span class="row-label" id="environment-label"><Layers size={14} aria-hidden="true" />{$t("connections.environment.label")}</span>
          <div class="ui-segmented environment-options" use:glide={'[aria-checked="true"]'} use:radioKeys role="radiogroup" aria-labelledby="environment-label">
            {#each CONNECTION_ENVIRONMENTS as option (option)}
              <button
                class="environment-option {option}"
                class:selected={environment === option}
                type="button"
                role="radio"
                aria-checked={environment === option}
                disabled={busy}
                onclick={() => (environment = environment === option ? undefined : option)}
              >
                {$t(`connections.environment.${option}`)}
              </button>
            {/each}
          </div>
        </div>
        <div class="side">
          <span class="row-label" aria-hidden="true">{$t("connections.color.button")}</span>
          <ColorPicker bind:value={color} disabled={busy} />
        </div>
        </div>
        </div>

        <div class="block">
        <div class="pair">
          <Field
            label={$t("connections.form.host")}
            icon={Server}
            id="host"
            name="host"
            bind:value={host}
            error={errors.host && $t(errors.host)}
            autocomplete="url"
            orientation="horizontal"
            required
            disabled={busy}
          />

          <Field
            label={$t("connections.form.port")}
            id="port"
            name="port"
            type="number"
            bind:value={port}
            error={errors.port && $t(errors.port)}
            min={1}
            max={65535}
            orientation="compact"
            required
            disabled={busy}
          />
        </div>

        <Field
          label={$t("connections.form.database")}
          icon={Database}
          id="database"
          name="database"
          bind:value={database}
          placeholder={$t("connections.form.databaseAll")}
          autocomplete="off"
          orientation="horizontal"
          disabled={busy}
        />

        </div>

        <div class="block">
        <Field
          label={$t("connections.form.username")}
          icon={UserRound}
          id="username"
          name="username"
          bind:value={username}
          error={errors.username && $t(errors.username)}
          autocomplete="username"
          orientation="horizontal"
          required
          disabled={busy}
        />

        <div class="pair">
          <Field
            label={$t("connections.form.password")}
            icon={KeyRound}
            id="password"
            name="password"
            type="password"
            bind:value={password}
            placeholder={credentialLoading
              ? $t("common.loading")
              : hasStoredPassword
                ? $t("connections.form.passwordStored")
                : ""}
            autocomplete={hasStoredPassword ? "new-password" : "current-password"}
            orientation="horizontal"
            disabled={busy}
          />
          <Field
            label={$t("connections.form.passwordPolicy")}
            id="password-policy"
            name="password-policy"
            type="select"
            bind:value={passwordPolicy}
            options={passwordPolicyOptions}
            orientation="compact"
            disabled={busy}
          />
        </div>

        </div>

        <div class="block">
        <div class="ssl-row">
          <span class="row-label" id="ssl-label"><ShieldCheck size={14} aria-hidden="true" />{$t("connections.form.ssl")}</span>
          <div class="ssl-controls">
            <button
              class="ui-switch"
              type="button"
              role="switch"
              aria-checked={sslEnabled}
              aria-labelledby="ssl-label"
              disabled={busy}
              onclick={toggleSsl}
            >
              <span></span>
            </button>
            {#if sslEnabled}
              <button
                class="ssl-summary"
                type="button"
                aria-expanded={sslExpanded}
                aria-controls="ssl-modes"
                aria-label={$t("connections.form.ssl.options")}
                use:tooltip={$t("connections.form.ssl.options")}
                disabled={busy}
                onclick={() => (sslExpanded = !sslExpanded)}
              >
                {$t(`connections.form.tls.${tlsMode}`)}
                <ChevronDown size={14} class="ssl-chevron" aria-hidden="true" />
              </button>
            {:else}
              <span class="ssl-off">{$t("connections.form.tls.disabled")}</span>
            {/if}
          </div>

          {#if sslEnabled && sslExpanded}
            <div id="ssl-modes" class="ssl-modes" use:radioKeys role="radiogroup" aria-labelledby="ssl-label" transition:unfold>
              {#each SSL_MODES as mode (mode)}
                <button
                  class="ssl-mode"
                  class:selected={tlsMode === mode}
                  type="button"
                  role="radio"
                  aria-checked={tlsMode === mode}
                  disabled={busy}
                  onclick={() => (tlsMode = mode)}
                >
                  <span class="radio" aria-hidden="true"></span>
                  <span class="ssl-mode-text">
                    <strong>{$t(`connections.form.tls.${mode}`)}</strong>
                    <span>{$t(`connections.form.tls.${mode}.description`)}</span>
                  </span>
                </button>
              {/each}
            </div>
          {/if}
        </div>

        {#if verifiesCertificate}
          <Field
            label={$t("connections.form.caCertificate")}
            id="ca-certificate"
            name="ca-certificate"
            bind:value={caCertificatePath}
            placeholder={$t("connections.form.caCertificatePlaceholder")}
            autocomplete="off"
            orientation="horizontal"
            disabled={busy}
          />
        {/if}
        </div>

        {@render feedback()}
      </div>
      {/if}

    </div>

    <footer>
      <button class="test-action" type="button" onclick={handleTest} disabled={busy}>
        <PlugZap size={14} aria-hidden="true" />
        {testing ? $t("connections.form.testing") : $t(testsTunnel ? "connections.form.testTunnel" : "connections.form.test")}
      </button>

      <div class="primary-actions" data-dialog-actions>
        <Button type="button" variant="secondary" onclick={() => dialogEl?.close()} disabled={busy}>
          {$t("common.cancel")}
        </Button>
        <Button type="submit" variant="primary" loading={$connection.connecting || saving} disabled={busy}>
          {$connection.connecting
            ? $t("connections.form.connecting")
            : saving
              ? $t("connections.form.saving")
              : $t(intent === "edit" || intent === "save" ? "connections.form.save" : "connections.form.saveAndConnect")}
        </Button>
      </div>

      <div class="test-area" bind:this={testArea}>
        {#if testSummary && !testing}
          <button
            type="button"
            class={`test-badge ${testSummary.outcome}`}
            aria-expanded={testPopoverOpen}
            aria-controls="test-report"
            use:tooltip={$t("connections.form.testDetail")}
            onclick={() => (testPopoverOpen = !testPopoverOpen)}
          >
            {#if testSummary.outcome === "success"}
              <CircleCheck size={14} aria-hidden="true" />
            {:else}
              <CircleX size={14} aria-hidden="true" />
            {/if}
            <span>{testSummary.badge}</span>
          </button>
        {/if}

        {#if testSummary && testPopoverOpen}
          <div
            id="test-report"
            class={`test-popover ${testSummary.outcome}`}
            role={testSummary.outcome === "error" ? "alert" : "status"}
          >
            <div class="test-popover-header">
              <strong>{testSummary.title}</strong>
              <button
                type="button"
                class="copy-report"
                onclick={() => testSummary && copy(summaryText(testSummary), "test")}
              >
                {#if copied === "test"}
                  <Check size={14} aria-hidden="true" /> {$t("connections.form.copied")}
                {:else}
                  <Copy size={14} aria-hidden="true" /> {$t("connections.form.copy")}
                {/if}
              </button>
            </div>
            <dl>
              {#each testSummary.lines as line (line.label)}
                <dt>{line.label}</dt>
                <dd class:line-warning={line.warning}>
                  {#if line.warning}
                    <TriangleAlert size={14} aria-hidden="true" />
                  {/if}
                  {line.value}
                </dd>
              {/each}
            </dl>
          </div>
        {/if}
      </div>
    </footer>
  </form>
  {/if}
  <header class="dialog-header">
    {#if picking && driver}
      <button class="icon-action" type="button" aria-label={$t("connections.engine.back")} use:tooltip={$t("connections.engine.back")} onclick={() => (picking = false)}>
        <ArrowLeft size={16} aria-hidden="true" />
      </button>
    {:else if driver && !picking}
      <DriverLogo {driver} {color} size={31} tile />
    {/if}
    <div class="dialog-title">
      <h1 id="connection-dialog-title">{$t(intent === "edit" ? "connections.landing.editTitle" : "connections.newConnection")}</h1>
      {#if !picking}
        <div class="address">
          <code use:tooltip={{ label: connectionUrl, whenCut: true }}>{connectionUrl}{#if tunnels.host}<span class="from">{$t("connections.form.from", { host: tunnels.host })}</span>{/if}</code>
          <button
            type="button"
            class="icon-action"
            aria-label={$t("connections.form.copyUrl")}
            use:tooltip={copied === "url" ? $t("connections.form.urlCopied") : $t("connections.form.copyUrl")}
            onclick={() => copy(connectionUrl, "url")}
          >
            {#if copied === "url"}
              <Check size={14} aria-hidden="true" />
            {:else}
              <Copy size={14} aria-hidden="true" />
            {/if}
          </button>
        </div>
      {/if}
    </div>
    {#if driverDefinition && !picking && !profile}
      <button
        class="engine-button"
        type="button"
        aria-label={$t("connections.engine.change")}
        use:tooltip={$t("connections.engine.change")}
        disabled={busy}
        onclick={() => (picking = true)}
      >
        {driverDefinition.name}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
    {/if}
    <button class="close" type="button" aria-label={$t("common.close")} onclick={requestClose} disabled={busy}>
      <X size={16} aria-hidden="true" />
    </button>
  </header>
</dialog>

{#if confirmingDiscard}
  <ConfirmDialog
    title={$t("connections.form.discard.title")}
    message={$t("connections.form.discard.message")}
    confirmLabel={$t("common.discard")}
    onconfirm={() => {
      confirmingDiscard = false;
      dialogEl?.close();
    }}
    oncancel={() => (confirmingDiscard = false)}
  />
{/if}

<style>
  dialog {
    width: min(45rem, calc(100vw - 2rem));
    max-width: none;
    max-height: none;
    margin: var(--page-top) auto 0;
    padding: 0;
    overflow: visible;
  }

  dialog[open] {
    display: flex;
    flex-direction: column;
  }

  .dialog-header {
    order: -1;
    display: flex;
    min-height: 2.25rem;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-5) var(--space-5) var(--space-4) calc(var(--space-5) + var(--frame-gap));
  }

  .dialog-title {
    flex: 1;
    min-width: 0;
  }

  h1 {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: var(--font-weight-heading);
    letter-spacing: var(--tracking-heading);
    line-height: var(--leading-heading);
  }

  .engine-button {
    display: inline-flex;
    flex-shrink: 0;
    height: 2rem;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--control-track);
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }

  .engine-button:hover:not(:disabled) {
    background: var(--surface-hover);
  }

  .close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 6px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition:
      color var(--duration-fast),
      background-color var(--duration-fast);
  }

  .close:hover:not(:disabled) {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .close:focus-visible,
  .engine-button:focus-visible,
  .test-action:focus-visible,
  .test-badge:focus-visible,
  .copy-report:focus-visible,
  .icon-action:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .close:disabled {
    color: var(--control-disabled);
    cursor: not-allowed;
  }

  /* Elegir motor y llenar los datos son dos pasos: el que llega, entra. */
  header ~ :global(*) {
    animation: step-in var(--duration-move) var(--ease-out) backwards;
  }

  @keyframes step-in {
    from {
      opacity: 0;
      translate: 8px 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    header ~ :global(*) {
      animation: none;
    }
  }

  form {
    display: flex;
    max-height: calc(100vh - var(--page-top) - 6rem);
    flex-direction: column;
  }

  .form-body {
    display: flex;
    flex-direction: column;
    gap: var(--frame-gap);
    overflow-y: auto;
    padding: 0 var(--frame-gap);
  }

  /* El desvanecido (scrollFade) recortaria el menu abierto. */
  .form-body:has(:global([aria-haspopup][aria-expanded="true"])) {
    mask-image: none !important;
  }

  .form-body :global(.section) {
    display: flex;
    flex-direction: column;
    gap: calc(var(--space-6) + var(--space-1));
    padding: var(--space-5);
    border-radius: var(--card-radius);
    background: var(--surface-content);
    /* Las dos pestañas miden lo mismo: la ventana no salta. */
    min-height: 24.125rem;
    flex-shrink: 0;
    box-sizing: border-box;
  }

  .form-body :global(.row-label.sub) {
    padding-left: calc(14px + var(--space-2));
    white-space: nowrap;
  }

  .tabs {
    display: flex;
    gap: var(--space-1);
    padding: 0 calc(var(--space-5) + var(--frame-gap)) var(--space-3);
  }

  .tabs .result-tab {
    height: 2rem;
    padding: 0 14px;
    font-size: 0.8125rem;
  }

  .from {
    margin-left: 1ch;
  }

  /* Que es, donde esta y con que cuenta se entra: lo separa el espacio. */
  .form-body :global(.block) {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .form-body :global(.environment-row) {
    display: grid;
    grid-template-columns: 7.5rem minmax(0, 1fr);
    align-items: center;
    column-gap: var(--space-4);
    row-gap: var(--space-2);
  }

  .form-body :global(.environment-options) {
    display: flex;
    min-width: 0;
  }

  .form-body :global(.environment-option) {
    flex: 1 1 auto;
    justify-content: center;
  }

  .form-body :global(.environment-option).production.selected {
    color: var(--danger);
  }

  .form-body :global(.environment-option).production.selected::before {
    background: color-mix(in srgb, var(--danger) 16%, var(--surface));
  }

  .form-body :global(.environment-option):disabled {
    cursor: default;
  }

  .form-body :global(.ssl-row) {
    display: grid;
    grid-template-columns: 7.5rem minmax(0, 1fr);
    align-items: center;
    column-gap: var(--space-4);
    row-gap: var(--space-2);
  }

  .form-body :global(.ssl-controls) {
    display: flex;
    min-height: 2.125rem;
    align-items: center;
    gap: var(--space-3);
  }





  .ssl-summary:focus-visible,
  .ssl-mode:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .ssl-summary:disabled,
  .ssl-mode:disabled {
    cursor: default;
  }

  .ssl-summary {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 0;
    border: 0;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
    transition: color var(--duration-fast);
  }

  .ssl-summary:hover:not(:disabled) {
    color: var(--text-primary);
  }

  .ssl-summary :global(.ssl-chevron) {
    transition: transform var(--duration-fast);
  }

  .ssl-summary[aria-expanded="true"] :global(.ssl-chevron) {
    transform: rotate(180deg);
  }

  .form-body :global(.ssl-off) {
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .ssl-modes {
    display: flex;
    grid-column: 2;
    flex-direction: column;
    gap: 2px;
  }

  .ssl-mode {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-radius: calc(var(--radius-sm) - 2px);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color var(--duration-fast);
  }

  .ssl-mode:hover:not(:disabled, .selected) {
    background: color-mix(in srgb, var(--text-primary) 4%, transparent);
  }

  .ssl-mode.selected {
    background: var(--control-track);
  }

  .radio {
    flex-shrink: 0;
    width: 0.875rem;
    height: 0.875rem;
    margin-top: 2px;
    box-sizing: border-box;
    border: 1px solid var(--control-border);
    border-radius: 50%;
    transition:
      border-color var(--duration-fast),
      border-width var(--duration-fast);
  }

  .ssl-mode.selected .radio {
    border: 4px solid var(--accent);
  }

  .ssl-mode-text {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 2px;
  }

  .ssl-mode-text strong {
    font-size: 0.8125rem;
    font-weight: 500;
  }

  .ssl-mode-text span {
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  /* Mismo tamaño que las etiquetas de Field: una sola columna de rotulos. */
  .form-body :global(.row-label) {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-primary);
    font-size: 0.8125rem;
  }

  .form-body :global(.row-label svg) {
    flex-shrink: 0;
    color: var(--text-secondary);
  }

  /* Campo principal y, a su derecha, uno corto. Todas las filas comparten las
     dos columnas y sus rotulos. */
  .form-body :global(.pair) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 13.5rem;
    align-items: start;
    gap: var(--space-5);
  }

  .form-body :global(.side),
  .form-body :global(.pair > .field.compact) {
    display: grid;
    grid-template-columns: 4.25rem minmax(0, 1fr);
    align-items: center;
    column-gap: var(--space-2);
  }

  .address {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-1);
    height: 1.25rem;
  }

  .address .icon-action {
    padding: 4px;
  }

  .address code {
    min-width: 0;
    overflow: hidden;
    color: var(--text-secondary);
    font-family: var(--font-mono);
    font-size: 0.75rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .icon-action {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    padding: 6px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .icon-action:hover {
    background: var(--surface);
    color: var(--text-primary);
  }

  .feedback {
    scroll-margin-bottom: var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--danger) 9%, transparent);
    font-size: 0.8125rem;
    line-height: 1.4;
  }

  .feedback.with-action {
    flex-direction: row;
    align-items: flex-start;
    gap: var(--space-2);
  }

  .feedback-text {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: var(--space-1);
  }

  .feedback.with-action .icon-action {
    margin: -4px -4px 0 0;
  }

  .feedback strong {
    color: var(--danger);
  }

  .feedback strong {
    font-weight: 600;
  }

  .feedback span {
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  footer {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) calc(var(--space-5) + var(--frame-gap));
  }

  .test-area {
    position: relative;
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-3);
  }

  .test-action {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) 0;
    border: 0;
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }

  .test-action:hover:not(:disabled) {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .test-action:disabled {
    color: var(--control-disabled);
    cursor: not-allowed;
  }

  /* Verde de exito del tema (--success): el accent de la app es azul y el
     resultado tiene que leerse como exito de un vistazo. */
  .test-badge {
    --outcome: var(--success);
    display: inline-flex;
    min-width: 0;
    align-items: center;
    gap: 5px;
    padding: 2px 6px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }

  .test-badge span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .test-badge :global(svg) {
    flex-shrink: 0;
    color: var(--outcome);
  }

  .test-badge:hover {
    background: var(--surface);
    color: var(--text-primary);
  }

  .test-badge.error,
  .test-popover.error {
    --outcome: var(--danger);
  }

  .test-popover {
    --outcome: var(--success);
    position: absolute;
    z-index: 10;
    bottom: calc(100% + var(--space-3));
    left: calc(var(--space-2) * -1);
    width: min(30rem, calc(100vw - 4rem));
    box-sizing: border-box;
    padding: var(--space-3) var(--space-4) var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-elevated);
    box-shadow: var(--shadow-elevated);
    font-size: 0.8125rem;
    animation: popover-in var(--duration-fast) ease-out;
  }

  @keyframes popover-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }

  .test-popover-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }

  .test-popover-header strong {
    color: var(--outcome);
    font-weight: 600;
  }

  .copy-report {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 6px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: 0.75rem;
    cursor: pointer;
  }

  .copy-report:hover {
    background: var(--surface);
  }

  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 4px var(--space-4);
    margin: 0;
  }

  dt {
    color: var(--text-secondary);
  }

  dd {
    margin: 0;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  /* Una linea que pide atencion (SSL sin cifrar): el resultado sigue siendo
     exito, solo esa linea va en el color de advertencia. */
  dd.line-warning {
    color: var(--warning);
  }

  dd.line-warning :global(svg) {
    margin-right: 4px;
    vertical-align: -2px;
  }

  .primary-actions {
    order: 1;
    margin-inline-start: auto;
    display: flex;
    flex-shrink: 0;
    gap: var(--space-2);
  }

  @media (prefers-reduced-motion: reduce) {
    .test-popover {
      animation: none;
    }
  }
</style>
