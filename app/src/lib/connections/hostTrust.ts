import { writable } from "svelte/store";
import { invoke } from "$lib/backend";
import { toConnectionFailure } from "$lib/connections/connectionErrors";
import type { SshHostKey } from "$lib/types";

// La pregunta de la primera vez con un servidor SSH. El backend falla con la
// clave que vio; si el usuario confia en ella se anota y se intenta otra vez.

export interface TrustRequest {
  key: SshHostKey;
  answer: (trust: boolean) => void;
}

// La que esta a la vista (TrustHostDialog.svelte).
export const trustRequest = writable<TrustRequest | null>(null);

const asked = new Map<string, Promise<boolean>>();
let last: Promise<unknown> = Promise.resolve();

// Varias conexiones pueden llegar a la vez por el mismo servidor: una sola
// pregunta para todas. Las de servidores distintos, una detras de otra.
function askTrust(key: SshHostKey): Promise<boolean> {
  const id = `${key.host}:${key.port} ${key.key}`;
  let question = asked.get(id);
  if (!question) {
    question = last.then(async () => {
      const trust = await new Promise<boolean>((resolve) => trustRequest.set({ key, answer: resolve }));
      trustRequest.set(null);
      if (trust) await invoke("trust_ssh_host", { host: key.host, port: key.port, key: key.key });
      return trust;
    });
    asked.set(id, question);
    last = question.catch(() => {}).finally(() => asked.delete(id));
  }
  return question;
}

// Con varios servidores de por medio, puede haber una pregunta por cada uno.
export async function withTrust<T>(attempt: () => Promise<T>): Promise<T> {
  const seen = new Set<string>();
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      const { kind, hostKey } = toConnectionFailure(error);
      // Anotada y aun desconocida: no se pregunta sin fin.
      if (kind !== "sshHostKeyUnknown" || !hostKey || seen.has(hostKey.key) || !(await askTrust(hostKey))) throw error;
      seen.add(hostKey.key);
    }
  }
}
