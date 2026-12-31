// Las acciones del agente sobre las filas de una grilla. Lo que hacen es de
// lib/data/liveData.ts; aqui se cuenta, sin una sola fila.
import { get } from "svelte/store";
import { t } from "$lib/i18n";
import type { AgentWorkspace } from "$lib/agent/actions";
import { AgentActionError, type AgentKind } from "$lib/agent/bridge";
import type { EditRequest, LiveData } from "$lib/data/liveData";
import type { ExplorerTable } from "$lib/types";

type Live = Pick<LiveData, "show" | "mark" | "unmark" | "propose" | "decision" | "withdraw">;

export function dataActions(workspace: AgentWorkspace) {
  function live(): Live {
    if (!workspace.data) throw new AgentActionError("not_available", "This window cannot show data tabs.");
    if (!workspace.explorer()) throw new AgentActionError("no_connection", "This window has no database connection.", true);
    return workspace.data;
  }

  // Una pestaña con filas de otra conexion no se resalta ni se edita desde aqui.
  function own(tabId: string | null | undefined): void {
    if (tabId && workspace.visible?.(tabId) === false) {
      throw new AgentActionError("not_found", "No tab with that id is open. Read the context again.", true);
    }
  }

  return {
    // La pide Rust con lo que leyo (services/agent_query.rs).
    show_data(request: Parameters<Live["show"]>[0], _signal: AbortSignal, agent: AgentKind) {
      own(request.tabId);
      return live().show(request, agent);
    },
    async mark_rows({ tabId, where, label }: { tabId: string; where?: string; label?: string }, signal: AbortSignal) {
      own(tabId);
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
    async propose_changes({ tabId, more, ...request }: { tabId: string; more?: boolean } & EditRequest, signal: AbortSignal, agent: AgentKind) {
      own(tabId);
      const since = performance.now();
      const { changed, unchanged, pending, missing } = await live().propose(tabId, agent, request, signal);
      const drafted = {
        rows: changed,
        ...(unchanged > 0 ? { alreadyHadThoseValues: unchanged } : {}),
        ...(pending > changed ? { rowsInDraft: pending } : {}),
      };
      // No se puede aplicar todavia: que pregunte ya, sin esperar.
      if (missing.length > 0) {
        return { status: "incomplete", ...drafted, missing, hint: `The new row is in the grid. In one plain sentence, say what is missing in everyday words (what each column means, not its name) and that they can tell you or press «${get(t)("data.complete")}» over the grid. No question form.` };
      }
      // Falta otra parte del mismo pedido: el usuario decide una sola vez.
      if (more) return { status: "drafted", ...drafted, hint: "Send the next part now. The last one, without more, waits for the user." };
      const decision = await live().decision(tabId, since, signal);
      if (decision.status === "applied") {
        return {
          status: "applied",
          rowsSaved: decision.rows,
          ...(decision.retouched > 0
            ? { changedByUser: decision.retouched, hint: `In ${decision.retouched} of them the user saved something other than what you proposed: say so, and do not claim every row has your value.` }
            : {}),
        };
      }
      if (decision.status === "failed") {
        return { status: "rejected_by_database", error: decision.error, hint: "Nothing was written and the draft stays in the grid. The user did not discard it. Explain the reason in plain words and offer a way out." };
      }
      if (decision.status === "discarded") return { status: "discarded" };
      return { status: "still_open", ...drafted, hint: "Nothing is written. The draft stays in the grid and the user is writing to you." };
    },
    async control_grid({ tabId, action, column }: { tabId: string; action: string; column?: string }) {
      live();
      own(tabId);
      const failure = await workspace.data!.control(tabId, action, column);
      if (failure) throw new AgentActionError("not_available", failure, true);
      return { status: "done" };
    },
    discard_changes({ tabId }: { tabId: string }) {
      own(tabId);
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
