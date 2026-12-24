// Las acciones del agente sobre las filas de una grilla. Lo que hacen es de
// lib/data/liveData.ts; aqui se cuenta, sin una sola fila.
import type { AgentWorkspace } from "$lib/agent/actions";
import { AgentActionError, type AgentKind } from "$lib/agent/bridge";
import type { LiveData } from "$lib/data/liveData";
import type { ExplorerTable } from "$lib/types";

type Live = Pick<LiveData, "show" | "mark" | "unmark" | "propose" | "withdraw">;

export function dataActions(workspace: AgentWorkspace) {
  function live(): Live {
    if (!workspace.data) throw new AgentActionError("not_available", "This window cannot show data tabs.");
    if (!workspace.explorer()) throw new AgentActionError("no_connection", "This window has no database connection.", true);
    return workspace.data;
  }

  return {
    // La pide Rust con lo que leyo (services/agent_query.rs).
    show_data: (request: Parameters<Live["show"]>[0], _signal: AbortSignal, agent: AgentKind) => live().show(request, agent),
    async mark_rows({ tabId, where, label }: { tabId: string; where?: string; label?: string }, signal: AbortSignal) {
      if (!where?.trim()) {
        live().unmark(tabId);
        return { status: "cleared" };
      }
      const { matches, inSight } = await live().mark(tabId, where.trim(), label?.trim() || where.trim(), signal);
      return {
        status: matches === 0 ? "no_match" : "marked",
        matches,
        inSight,
        ...(inSight < matches ? { hint: "The rest are in other pages of the grid. show_data with that condition shows them together." } : {}),
      };
    },
    async propose_changes(
      { tabId, ...request }: { tabId: string } & Parameters<Live["propose"]>[2],
      signal: AbortSignal,
      agent: AgentKind,
    ) {
      const { rows, unchanged } = await live().propose(tabId, agent, request, signal);
      return {
        status: "waiting_for_user",
        rows,
        ...(unchanged > 0 ? { alreadyHadThoseValues: unchanged } : {}),
        hint: "Nothing is written yet. The user reviews and applies it above the grid.",
      };
    },
    discard_changes({ tabId }: { tabId: string }) {
      live().withdraw(tabId);
      return { status: "discarded" };
    },
  };
}

const MAX_SIMILAR = 8;

// Las palabras de un nombre, sin plural: `facturas_proveedor` y
// `FacturaDetalle` comparten «factura».
function words(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .map((word) => word.replace(/(?:es|s)$/, ""))
    .filter((word) => word.length >= 4);
}

// Otras tablas a las que el usuario pudo referirse con las mismas palabras: el
// agente pregunta en vez de elegir la primera.
export function similarTables(schemas: { schema: string; tables: ExplorerTable[] }[], schema: string, table: string): string[] {
  const own = new Set(words(table));
  return schemas
    .flatMap((objects) => objects.tables.map((item) => ({ schema: objects.schema, name: item.name })))
    .filter((item) => !(item.schema === schema && item.name === table) && words(item.name).some((word) => own.has(word)))
    .slice(0, MAX_SIMILAR)
    .map((item) => `${item.schema}.${item.name}`);
}
