// Las acciones del agente sobre reportes y explicaciones. El contenido y sus
// reglas son de lib/report; aqui se traduce lo que falla a algo que el modelo
// pueda corregir.
import type { AgentWorkspace } from "$lib/agent/actions";
import { AgentActionError } from "$lib/agent/bridge";
import { chartGuide } from "$lib/report/charts/guide";
import { DRAWING_GUIDE } from "$lib/report/drawing";
import { MAX_BARS } from "$lib/report/charts/catalog";
import { column } from "$lib/report/data";
import type { ReportDefinition, SurfaceDefinition } from "$lib/report/schema";
import { Interrupted, ReadFailed, findingOf, isEmpty, type Surface } from "$lib/report/surfaces";
import { Invalid, readDefinition } from "$lib/report/validate";
import { isSqlConsole } from "$lib/stores/queryConsoles";

function agentError(error: unknown): unknown {
  if (error instanceof Invalid) {
    return new AgentActionError("invalid_definition", "Nothing changed. Fix these and send it again.", true, { errors: error.errors });
  }
  if (error instanceof ReadFailed) {
    const { code, message, details } = error.failure.agent;
    return new AgentActionError(code, `Nothing changed. Dataset "${error.dataset}": ${message}`, true, details);
  }
  if (error instanceof Interrupted) {
    return error.reason === "replaced"
      ? new AgentActionError("conflict", "The user changed the report meanwhile. Read it again with get_report.", true)
      : new AgentActionError("cancelled", "The user stopped it. Do not try again unless they ask; then call begin_update first.");
  }
  return error;
}

async function translated<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw agentError(error);
  }
}

// Lo que tienen elegido los filtros. Un valor que salio de la base no se
// cuenta: es dato, y nadie dio permiso para enviarlo.
function visibleValues(definition: ReportDefinition, values: Surface["values"]) {
  return Object.fromEntries(
    definition.parameters.map((item) => {
      const value = values[item.id] ?? null;
      const known = item.type === "month" || !item.optionsFrom || value === null || value === item.value;
      return [item.id, known ? value : "(chosen by the user)"];
    }),
  );
}

// Que se leyo, sin una sola fila.
function summary(surface: Surface) {
  const datasets = Object.entries(surface.data).map(([id, data]) => ({
    id,
    rows: data.rows.length,
    ...(data.truncated ? { truncated: true, totalRows: data.total, hint: "Only the first rows are drawn. Aggregate in SQL." } : {}),
  }));
  const { definition } = surface;
  const cut = definition.nodes.flatMap((node) => {
    if (node.type !== "chart" || !node.fields?.category || !surface.data[node.dataset]) return [];
    const limit = node.kind === "donut" || node.kind === "rose" ? 6 : node.kind === "horizontalBar" ? MAX_BARS : Infinity;
    const at = column(surface.data[node.dataset], node.fields.category);
    const of = new Set(surface.data[node.dataset].rows.map((row) => row[at])).size;
    return of > limit ? [{ node: node.id, of, drawn: limit === 6 ? "the 5 largest, the rest as Others" : `the ${limit} largest` }] : [];
  });
  const text = definition.kind === "report" ? { finding: findingOf(surface) ? "shown" : "none" } : {};
  return {
    surfaceId: surface.id,
    revision: surface.revision,
    ...(definition.kind === "report" && definition.parameters.length > 0 ? { showing: visibleValues(definition, surface.values) } : {}),
    ...text,
    ...(cut.length > 0 ? { cut, cutHint: "Not everything is drawn: tell the user, or choose another chart." } : {}),
    ...(datasets.length > 0 ? { datasets } : {}),
    ...(isEmpty(surface) ? { empty: true, hint: "No data for these values: the user sees an empty state." } : {}),
  };
}

const needsCharts = (definition: SurfaceDefinition) => definition.nodes.some((node) => node.type === "lineChart" || node.type === "chart");

const flat = (sql: string) => sql.replace(/\s+/g, " ").trim();

export function surfaceActions(workspace: AgentWorkspace) {
  const { surfaces } = workspace;

  function surface(id: string): Surface {
    const found = surfaces.find(id);
    if (!found || !workspace.tabs().some((tab) => tab.id === id)) {
      throw new AgentActionError("not_found", "No report or explanation with that id is open. Read the context again.", true);
    }
    return found;
  }

  // El SQL de cada consola que se explica. Lo que dice explicar un trozo tiene
  // que estar en ella, tal cual.
  function sourcesOf(definition: SurfaceDefinition, current?: Surface): Surface["sources"] {
    const sources: Surface["sources"] = {};
    if (definition.kind !== "explanation") return sources;
    const errors: string[] = [];
    for (const node of definition.nodes) {
      if (!node.tabId) continue;
      // La que no cambio sigue explicando el SQL de entonces.
      const same = current?.definition.nodes.some((old) => JSON.stringify(old) === JSON.stringify(node));
      if (same && current?.sources[node.id]) {
        sources[node.id] = current.sources[node.id];
        continue;
      }
      const tab = workspace.tabs().find((item) => item.id === node.tabId && isSqlConsole(item));
      if (!tab) {
        errors.push(`nodes.${node.id}: no console with the id "${node.tabId}" is open.`);
        continue;
      }
      const sql = workspace.sql(tab.id);
      sources[node.id] = { tabId: tab.id, sql, title: workspace.title(tab) };
      if (node.type !== "querySteps") continue;
      node.steps.forEach((step, index) => {
        if (!flat(sql).includes(flat(step.code))) errors.push(`nodes.${node.id}.steps[${index}]: that code is not in the console. Copy it literally.`);
      });
    }
    if (errors.length > 0) throw new Invalid(errors);
    return sources;
  }

  // El reporte sobre el que se puede empezar a cambiar.
  function editable(id: string, baseRevision: number): Surface {
    const current = surface(id);
    if (current.busy?.what === "create") throw new AgentActionError("not_ready", "It is still being created.", true);
    if (current.busy?.what === "agent") throw new AgentActionError("busy", "Another change is running. Wait for it.", true);
    if (current.revision !== baseRevision) {
      throw new AgentActionError("conflict", `It is at revision ${current.revision}. Read it again with get_report.`, true, { revision: current.revision });
    }
    return current;
  }

  // El usuario ya ve el reporte; el agente espera el total de lo cortado.
  async function read(shown: Surface, signal: AbortSignal) {
    await surfaces.counted(shown.id, signal);
    return summary(shown);
  }

  return {
    create_report: ({ definition }: { definition: unknown }, signal: AbortSignal) =>
      translated(async () => {
        if (!workspace.explorer()) throw new AgentActionError("no_connection", "This window has no database connection.", true);
        const connection = workspace.connection?.() ?? null;
        const report = readDefinition("report", definition, surfaces.lexical(connection));
        const created = await surfaces.create(report, { connection, signal, prepare: needsCharts(report) ? workspace.loadCharts : undefined });
        return { status: "created", ...(await read(created, signal)) };
      }),
    create_explanation: ({ definition }: { definition: unknown }, signal: AbortSignal) =>
      translated(async () => {
        const connection = workspace.connection?.() ?? null;
        const explanation = readDefinition("explanation", definition, surfaces.lexical(connection));
        const created = await surfaces.create(explanation, { connection, signal, sources: sourcesOf(explanation) });
        return { status: "created", ...(await read(created, signal)) };
      }),
    get_report({ surfaceId }: { surfaceId: string }) {
      const { definition, revision, values, compare, selected } = surface(surfaceId);
      const visible = definition.kind === "report" ? visibleValues(definition, values) : undefined;
      return { surfaceId, revision, definition, ...(visible ? { values: visible, compare } : {}), selectedNode: selected };
    },
    begin_update({ surfaceId, baseRevision, nodes = [] }: { surfaceId: string; baseRevision: number; nodes?: string[] }) {
      const { revision } = editable(surfaceId, baseRevision);
      surfaces.beginUpdate(surfaceId, nodes);
      return { status: "started", surfaceId, revision };
    },
    update_report: (
      { surfaceId, baseRevision, operations }: { surfaceId: string; baseRevision: number; operations: unknown[] },
      signal: AbortSignal,
    ) =>
      translated(async () => {
        if (editable(surfaceId, baseRevision).busy?.what === "values") {
          throw new AgentActionError("busy", "The user is changing its month or filters. Wait and read it again.", true);
        }
        const prepare = (definition: SurfaceDefinition) => (needsCharts(definition) ? workspace.loadCharts() : undefined);
        return { status: "updated", ...(await read(await surfaces.update(surfaceId, operations, { signal, sources: sourcesOf, prepare }), signal)) };
      }),
    get_chart_catalog: ({ subject }: { subject: string }) => chartGuide(subject),
    get_drawing_guide: () => DRAWING_GUIDE,
  };
}
