// @vitest-environment happy-dom
import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

// Vitest va sin el compilador de Svelte: aqui basta con que guarde el valor.
vi.stubGlobal("$state", Object.assign(<T>(value: T) => value, { snapshot: <T>(value: T) => structuredClone(value) }));

const keyring = new Map<string, string>();
const invoke = vi.hoisted(() => vi.fn());
vi.mock("$lib/backend", () => ({ invoke }));
vi.mock("$app/environment", () => ({ browser: true }));
vi.mock("$lib/credentials", () => ({
  loadConnectionPassword: async (id: string) => keyring.get(id) ?? null,
  saveConnectionPassword: async (id: string, secret: string) => void keyring.set(id, secret),
  forgetConnectionPassword: async (id: string) => void keyring.delete(id),
}));

const { connectionProfiles } = await import("$lib/stores/connectionProfiles");
const { sshTunnels, newTunnel, parseTunnel, routeTo, savedRoute } = await import("$lib/stores/sshTunnels");
const { TunnelDrafts } = await import("./tunnelDrafts.svelte");
const { withTrust, trustRequest } = await import("./hostTrust");

const profile = (id: string, tunnelId?: string) =>
  ({ id, name: id, driver: "mysql", host: "db", port: 3306, database: "", username: "u", passwordPolicy: "never", tunnelId }) as unknown as ConnectionProfile;

beforeEach(() => {
  keyring.clear();
  localStorage.clear();
  sshTunnels.set([]);
  connectionProfiles.set([]);
  invoke.mockReset();
});

describe("los tuneles mientras se edita una conexion", () => {
  it("uno nuevo se guarda con su secreto en el llavero, nunca en el JSON", async () => {
    const drafts = new TunnelDrafts(null);
    expect([drafts.on, drafts.blank]).toEqual([false, true]);
    drafts.on = true;
    expect(drafts.valid).toBe(false);
    drafts.fill({ host: "bastion", username: "ana", port: 2222 });
    drafts.setAccess("password");
    drafts.typed[drafts.selected] = "s3creto";
    expect(drafts.valid).toBe(true);
    expect(drafts.config()?.servers).toMatchObject([{ host: "bastion", username: "ana", port: 2222, auth: "password", secret: "s3creto" }]);

    const { tunnelId } = await drafts.save();
    expect(get(sshTunnels)).toMatchObject([{ id: tunnelId, host: "bastion" }]);
    expect(keyring.get(`ssh:${tunnelId}`)).toBe("s3creto");
    expect(JSON.stringify(localStorage)).not.toContain("s3creto");
  });

  it("sin usar tunel no guarda el que quedo vacio", async () => {
    expect(await new TunnelDrafts(null).save()).toEqual({ tunnelId: undefined, tunnelPort: undefined });
    expect(get(sshTunnels)).toEqual([]);
  });

  it("nada cambia hasta guardar, y abrir el formulario no cuenta como cambio", async () => {
    const tunnel = newTunnel({ host: "bastion" });
    sshTunnels.set([tunnel]);
    const drafts = new TunnelDrafts(profile("a", tunnel.id));
    const before = drafts.snapshot();
    await drafts.hydrate();
    expect(drafts.snapshot()).toBe(before);
    drafts.current.username = "ana";
    expect(drafts.snapshot()).not.toBe(before);
    expect(get(sshTunnels)[0].username).toBe("");
  });

  it("cambiar el acceso olvida el secreto del anterior", async () => {
    const tunnel = newTunnel({ host: "bastion", access: "password" });
    sshTunnels.set([tunnel]);
    keyring.set(`ssh:${tunnel.id}`, "vieja");
    const drafts = new TunnelDrafts(profile("a", tunnel.id));
    await drafts.hydrate();
    expect(drafts.secret(tunnel.id)).toBe("vieja");
    drafts.setAccess("key");
    await drafts.save();
    expect(keyring.size).toBe(0);
  });

  it("eliminar uno lo quita de quien lo usaba y olvida su secreto", async () => {
    const outer = newTunnel({ host: "fuera", name: "Fuera" });
    const inner = newTunnel({ host: "dentro", name: "Dentro", via: outer.id });
    sshTunnels.set([outer, inner]);
    connectionProfiles.set([profile("a", outer.id), profile("b", outer.id)]);
    keyring.set(`ssh:${outer.id}`, "x");
    const drafts = new TunnelDrafts(profile("a", outer.id));
    expect(drafts.users).toEqual(["b", "Dentro"]);
    drafts.remove();
    await drafts.save();
    expect(get(sshTunnels)).toMatchObject([{ id: inner.id, via: undefined }]);
    expect(get(connectionProfiles)[1].tunnelId).toBeUndefined();
    expect(keyring.size).toBe(0);
  });

  it("no ofrece pasar por uno que ya pasa por el", () => {
    const outer = newTunnel({ host: "fuera" });
    const inner = newTunnel({ host: "dentro", via: outer.id });
    sshTunnels.set([outer, inner]);
    expect(new TunnelDrafts(profile("a", outer.id)).through).toEqual([]);
    expect(new TunnelDrafts(profile("a", inner.id)).through.map((tunnel) => tunnel.id)).toEqual([outer.id]);
  });
});

describe("el tunel de un perfil guardado", () => {
  it("lleva los servidores desde el primero, y un circulo no lo cuelga", async () => {
    const outer = newTunnel({ host: "fuera", access: "agent" });
    const inner = newTunnel({ host: "dentro", access: "password", via: outer.id });
    outer.via = inner.id;
    expect(routeTo([outer, inner], inner.id)).toHaveLength(2);
    sshTunnels.set([{ ...outer, via: undefined }, inner]);
    expect(await savedRoute(profile("a", inner.id))).toEqual({ ok: false, reason: "no-password" });
    keyring.set(`ssh:${inner.id}`, "x");
    expect(await savedRoute(profile("a", inner.id))).toMatchObject({ ok: true, tunnel: { servers: [{ host: "fuera" }, { host: "dentro", secret: "x" }], localPort: 0 } });
  });

  it("si ya no existe, falla en vez de conectar sin el", async () => {
    expect(await savedRoute(profile("a", "borrado"))).toMatchObject({ ok: false, error: { kind: "sshMissing" } });
    expect(await savedRoute(profile("a"))).toEqual({ ok: true, tunnel: null });
  });

  it("lo guardado a mano o por otra version no rompe la lectura", () => {
    expect(parseTunnel({ id: "1", host: "h", port: -4, access: "raro", keepAlive: "x" })).toMatchObject({ port: 22, access: "key", keepAlive: 30, useSshConfig: true });
    for (const broken of [null, 3, {}, { id: "1" }]) expect(parseTunnel(broken)).toBeNull();
  });
});

describe("la huella de un servidor nuevo", () => {
  const key = { host: "bastion", port: 22, algorithm: "ED25519", fingerprint: "SHA256:x", key: "ssh-ed25519 AAAA", recorded: null };
  const unknown = { kind: "sshHostKeyUnknown", detail: "", sshHost: "bastion", hostKey: key };

  it("se pregunta una vez para todas las conexiones que esperan", async () => {
    const shown: unknown[] = [];
    const stop = trustRequest.subscribe((request) => request && (shown.push(request.key), setTimeout(() => request.answer(true))));
    const attempt = () => {
      let known = false;
      return vi.fn(async () => {
        if (!known) {
          known = true;
          throw unknown;
        }
        return "abierta";
      });
    };
    expect(await Promise.all([withTrust(attempt()), withTrust(attempt())])).toEqual(["abierta", "abierta"]);
    expect(shown).toHaveLength(1);
    expect(invoke.mock.calls).toEqual([["trust_ssh_host", { host: "bastion", port: 22, key: key.key }]]);
    stop();
  });

  it("sin confiar no se anota ni se reintenta", async () => {
    const stop = trustRequest.subscribe((request) => request && setTimeout(() => request.answer(false)));
    const attempt = vi.fn(async () => Promise.reject(unknown));
    await expect(withTrust(attempt)).rejects.toBe(unknown);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
    stop();
  });

  it("si sigue sin conocerse despues de anotarla, no pregunta sin fin", async () => {
    const stop = trustRequest.subscribe((request) => request && setTimeout(() => request.answer(true)));
    const attempt = vi.fn(async () => Promise.reject(unknown));
    await expect(withTrust(attempt)).rejects.toBe(unknown);
    expect(attempt).toHaveBeenCalledTimes(2);
    stop();
  });
});
