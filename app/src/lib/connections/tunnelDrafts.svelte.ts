import { get } from "svelte/store";
import { forgetConnectionPassword, saveConnectionPassword } from "$lib/credentials";
import type { SshAddress } from "$lib/connections/sshAddress";
import { connectionProfiles, type ConnectionProfile } from "$lib/stores/connectionProfiles";
import {
  loadSecret,
  newTunnel,
  routeTo,
  saveTunnels,
  secretId,
  sshTunnels,
  tunnelConfig,
  tunnelName,
  type SshAccess,
  type SshConfigHost,
  type SshTunnel,
  type TunnelConfig,
} from "$lib/stores/sshTunnels";

// Los tuneles mientras se edita una conexion: nada cambia hasta guardarla.

const same = (a: SshTunnel, b: SshTunnel | undefined) => JSON.stringify(a) === JSON.stringify(b);
const isBlank = (tunnel: SshTunnel) => !tunnel.host.trim() && !tunnel.name;

export class TunnelDrafts {
  items = $state<SshTunnel[]>([]);
  selected = $state("");
  on = $state(false);
  localPort = $state<number | string>("");
  // Lo que se escribe y lo que ya estaba guardado, que nunca se muestra.
  typed = $state<Record<string, string>>({});
  stored = $state<Record<string, string | null>>({});
  #saved: SshTunnel[];
  #profileId: string | undefined;

  constructor(profile: ConnectionProfile | null) {
    this.#saved = get(sshTunnels);
    this.#profileId = profile?.id;
    this.items = this.#saved.length > 0 ? this.#saved.map((tunnel) => ({ ...tunnel })) : [newTunnel()];
    const used = this.items.find((tunnel) => tunnel.id === profile?.tunnelId);
    // Con uno que ya no existe se empieza uno nuevo, y se dice al conectar.
    this.selected = (used ?? this.items[0]).id;
    this.on = used !== undefined;
    this.localPort = profile?.tunnelPort ?? "";
  }

  get current(): SshTunnel {
    return this.items.find((tunnel) => tunnel.id === this.selected) ?? this.items[0];
  }

  // Los que se pueden nombrar: el que se esta empezando aun no.
  get named(): SshTunnel[] {
    return this.items.filter((tunnel) => !isBlank(tunnel));
  }

  get blank(): boolean {
    return isBlank(this.current);
  }

  get route(): SshTunnel[] {
    return this.on ? routeTo(this.items, this.selected) : [];
  }

  // El servidor por el que se sale hacia la base.
  get host(): string {
    return this.on ? this.current.host.trim() : "";
  }

  secret(id: string): string {
    return this.typed[id] || this.stored[id] || "";
  }

  // Los secretos guardados de los que se van a usar.
  async hydrate(): Promise<void> {
    for (const tunnel of this.route) {
      if (this.stored[tunnel.id] !== undefined) continue;
      this.stored[tunnel.id] = null;
      const saved = this.#saved.find((item) => item.id === tunnel.id);
      if (saved && saved.access === tunnel.access) this.stored[tunnel.id] = await loadSecret(saved);
    }
  }

  create(from: Partial<SshTunnel> = {}): void {
    const tunnel = newTunnel(from);
    // El que se empezo y quedo vacio deja su lugar.
    this.items = [...this.named, tunnel];
    this.selected = tunnel.id;
  }

  take(host: SshConfigHost): void {
    this.create({
      name: host.alias,
      alias: host.alias,
      host: host.host,
      port: host.port ?? 22,
      username: host.user ?? "",
      keyPath: host.identityFile ?? "",
    });
  }

  duplicate(name: string): void {
    const from = this.current;
    const { id } = from;
    this.create({ ...from, name });
    this.typed[this.selected] = this.secret(id);
  }

  setHost(host: string): void {
    const tunnel = this.current;
    if (tunnel.host === host) return;
    tunnel.host = host;
    // Ya no es el de ~/.ssh/config.
    tunnel.alias = undefined;
  }

  fill(address: SshAddress): void {
    const tunnel = this.current;
    this.setHost(address.host);
    if (address.username) tunnel.username = address.username;
    if (address.port) tunnel.port = address.port;
    if (address.keyPath) {
      this.setAccess("key");
      tunnel.keyPath = address.keyPath;
    }
  }

  // La contraseña de uno no es la frase del otro.
  setAccess(access: SshAccess): void {
    const tunnel = this.current;
    if (tunnel.access === access) return;
    tunnel.access = access;
    this.typed[tunnel.id] = "";
    this.stored[tunnel.id] = null;
  }

  // Por cuales puede pasar sin volver a si mismo.
  get through(): SshTunnel[] {
    return this.named.filter((tunnel) => !routeTo(this.items, tunnel.id).some((hop) => hop.id === this.selected));
  }

  // Quien mas pasa por el: otras conexiones y otros tuneles.
  get users(): string[] {
    const id = this.selected;
    return [
      ...get(connectionProfiles)
        .filter((profile) => profile.tunnelId === id && profile.id !== this.#profileId)
        .map((profile) => profile.name),
      ...this.items.filter((tunnel) => tunnel.via === id).map(tunnelName),
    ];
  }

  remove(): void {
    const id = this.selected;
    this.items = this.items.filter((tunnel) => tunnel.id !== id);
    for (const tunnel of this.items) if (tunnel.via === id) tunnel.via = undefined;
    if (this.items.length === 0) {
      this.items = [newTunnel()];
      this.on = false;
    }
    this.selected = this.items[0].id;
  }

  get port(): number | null {
    const text = String(this.localPort ?? "").trim();
    return text === "" ? 0 : Number.isInteger(Number(text)) && Number(text) > 0 && Number(text) <= 65535 ? Number(text) : null;
  }

  get validPort(): boolean {
    const { port } = this.current;
    return Number.isInteger(port) && port > 0 && port <= 65535;
  }

  get valid(): boolean {
    return !this.on || (this.current.host.trim() !== "" && this.validPort && this.port !== null);
  }

  config(): TunnelConfig | null {
    return this.on ? tunnelConfig(this.route, (id) => this.secret(id), this.port ?? 0) : null;
  }

  snapshot(): string {
    const typed = Object.entries(this.typed).filter(([, secret]) => secret);
    return JSON.stringify([this.on, this.on && this.selected, this.localPort, this.named, typed]);
  }

  // Guarda los tuneles y devuelve lo que la conexion recuerda.
  async save(): Promise<Pick<ConnectionProfile, "tunnelId" | "tunnelPort">> {
    const named = $state.snapshot(this.named).filter((tunnel) => tunnel.host.trim());
    const before = (id: string) => this.#saved.find((tunnel) => tunnel.id === id);
    const changed = named
      .map((tunnel) => ({ ...tunnel, host: tunnel.host.trim(), keepAlive: Math.max(0, Math.round(Number(tunnel.keepAlive) || 0)) }))
      .filter((tunnel) => !same(tunnel, before(tunnel.id)));
    for (const tunnel of named) {
      const { id, access, secretPolicy } = tunnel;
      const previous = before(id);
      const moved = previous && (previous.access !== access || previous.secretPolicy !== secretPolicy);
      if (previous && !this.typed[id] && !moved) continue;
      // Cambia donde se guarda: hay que tener lo que ya estaba.
      if (moved && previous.access === access && this.stored[id] === undefined) this.stored[id] = await loadSecret(previous);
      const secret = access === "agent" ? "" : this.secret(id);
      if (secret) await saveConnectionPassword(secretId(id), secret, secretPolicy);
      else if (previous) await forgetConnectionPassword(secretId(id));
    }
    const removed = this.#saved.filter((tunnel) => !this.items.some((item) => item.id === tunnel.id)).map((tunnel) => tunnel.id);
    await saveTunnels(changed, removed);
    return this.on ? { tunnelId: this.selected, tunnelPort: this.port || undefined } : { tunnelId: undefined, tunnelPort: undefined };
  }
}
