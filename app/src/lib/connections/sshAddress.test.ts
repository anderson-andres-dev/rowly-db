import { describe, expect, it } from "vitest";
import { parseSshAddress } from "./sshAddress";

describe("parseSshAddress", () => {
  it("reparte lo que se pega en «Servidor»", () => {
    expect(parseSshAddress("bastion")).toEqual({ host: "bastion", username: undefined, port: undefined });
    expect(parseSshAddress(" ana@bastion:2222 ")).toEqual({ host: "bastion", username: "ana", port: 2222 });
    expect(parseSshAddress("ssh://ana@bastion:2222/")).toEqual({ host: "bastion", username: "ana", port: 2222 });
    expect(parseSshAddress("ana@[::1]:2222")).toEqual({ host: "::1", username: "ana", port: 2222 });
    expect(parseSshAddress("fe80::1")?.host).toBe("fe80::1");
  });

  it("entiende la orden ssh entera", () => {
    const whole = { host: "bastion", username: "ana", port: 2222, keyPath: "~/.ssh/id work" };
    expect(parseSshAddress('ssh -p 2222 -i "~/.ssh/id work" ana@bastion')).toEqual(whole);
    expect(parseSshAddress("ssh -fN -p2222 -l ana -i '~/.ssh/id work' bastion uptime")).toEqual(whole);
    expect(parseSshAddress("ssh -L 3306:db:3306 ana@bastion")).toEqual({ host: "bastion", username: "ana", port: undefined, keyPath: undefined });
  });

  it("no toca lo que no entiende", () => {
    for (const text of ["", "ssh", "ssh -p 22", "dos palabras", "@bastion"]) expect(parseSshAddress(text)).toBeNull();
  });
});
