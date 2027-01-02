// Lo que se pega en «Servidor»: «ana@host:2222» o la orden ssh entera.

export interface SshAddress {
  host: string;
  username?: string;
  port?: number;
  keyPath?: string;
}

// Las opciones de ssh que llevan un valor detras.
const WITH_VALUE = "BbcDEeFIiJLlmOoPpQRSWw";

function portOf(text: string | undefined): number | undefined {
  const port = Number(text);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : undefined;
}

function splitDestination(text: string): SshAddress | null {
  const match = text
    .replace(/^ssh:\/\//, "")
    .replace(/\/$/, "")
    .match(/^(?:([^@\s]+)@)?(?:\[([^\]\s]+)\]|([^@:\s]+)|([0-9a-f:]+))(?::(\d+))?$/i);
  if (!match) return null;
  const [, username, bracketed, name, ipv6, port] = match;
  return { host: bracketed ?? name ?? ipv6, username, port: portOf(port) };
}

export function parseSshAddress(text: string): SshAddress | null {
  const words = text.trim().match(/"[^"]*"|'[^']*'|\S+/g)?.map((word) => word.replace(/^(["'])(.*)\1$/, "$2")) ?? [];
  if (words[0] !== "ssh") return words.length === 1 ? splitDestination(words[0]) : null;
  const options: Record<string, string> = {};
  for (let at = 1; at < words.length; at += 1) {
    const word = words[at];
    if (!word.startsWith("-")) {
      const address = splitDestination(word);
      if (!address) return null;
      return {
        host: address.host,
        username: address.username ?? options.l,
        port: address.port ?? portOf(options.p),
        keyPath: options.i,
      };
    }
    // «-p 2222», «-p2222» o varias sin valor juntas («-fN»).
    for (let letter = 1; letter < word.length; letter += 1) {
      if (!WITH_VALUE.includes(word[letter])) continue;
      options[word[letter]] = word.slice(letter + 1) || (words[(at += 1)] ?? "");
      break;
    }
  }
  return null;
}
