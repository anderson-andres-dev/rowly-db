// Los cambios que pide el agente sobre una revision, por id y todos o ninguno.
import type { DatasetDefinition, Parameter, ParameterValue, ReportDefinition, SurfaceDefinition, SurfaceNode } from "./schema";
import type { SqlLexical } from "$lib/sqlStatements";
import { Invalid, assertShape, assertTexts, validateDefinition } from "./validate";
import { isMonth } from "./periods";

export type Operation =
  | { op: "setTitle"; title: string }
  | { op: "setText"; subtitle?: string; finding?: string; notes?: string }
  | { op: "setCompare"; compare: boolean }
  | { op: "setParameters"; values: Record<string, ParameterValue> }
  | { op: "putNode"; node: SurfaceNode; after?: string }
  | { op: "putDataset"; dataset: DatasetDefinition }
  | { op: "putParameter"; parameter: Parameter }
  | { op: "removeNode" | "removeDataset" | "removeParameter"; id: string };

const NEEDS: Record<Operation["op"], [string[], string[]]> = {
  setTitle: [["title"], []],
  setText: [[], ["subtitle", "finding", "notes"]],
  setCompare: [["compare"], []],
  setParameters: [["values"], []],
  putNode: [["node"], ["after"]],
  putDataset: [["dataset"], []],
  putParameter: [["parameter"], []],
  removeNode: [["id"], []],
  removeDataset: [["id"], []],
  removeParameter: [["id"], []],
};

export interface Patched {
  definition: SurfaceDefinition;
  values: Record<string, ParameterValue>;
  compare: boolean | null;
  // Los nodos que cambian a la vista.
  touched: string[];
}

function put<T extends { id: string }>(items: T[], item: T, after?: string): T[] {
  const index = items.findIndex((other) => other.id === item.id);
  if (after === undefined) return index === -1 ? [...items, item] : items.with(index, item);
  const rest = items.filter((other) => other.id !== item.id);
  const at = rest.findIndex((other) => other.id === after);
  if (at === -1) throw new Invalid([`putNode: there is no node "${after}" to go after.`]);
  return rest.toSpliced(at + 1, 0, item);
}

function remove<T extends { id: string }>(items: T[], id: string, op: string): T[] {
  if (!items.some((item) => item.id === id)) throw new Invalid([`${op}: there is no "${id}".`]);
  return items.filter((item) => item.id !== id);
}

// Los valores que un parametro admite; los de optionsFrom se saben al leer.
export function checkValue(parameter: Parameter, value: ParameterValue): string | null {
  if (parameter.type === "month") {
    return value !== null && isMonth(value) && value >= parameter.from && value <= parameter.to
      ? null
      : `${parameter.id}: must be a month from ${parameter.from} to ${parameter.to}.`;
  }
  return value === null || !parameter.options || parameter.options.includes(value) ? null : `${parameter.id}: is not one of its options.`;
}

export function applyOperations(current: SurfaceDefinition, input: unknown[], lexical: SqlLexical): Patched {
  let next = structuredClone(current);
  const values: Record<string, ParameterValue> = {};
  let compare: boolean | null = null;
  const touched = new Set<string>();
  const datasets = new Set<string>();
  // La conclusion vino con estos cambios.
  let concluded = false;
  const report = (op: string): ReportDefinition => {
    if (next.kind !== "report") throw new Invalid([`${op}: an explanation has no such thing.`]);
    return next;
  };
  input.forEach((value, index) => {
    const path = `operations[${index}]`;
    assertShape(value, "operation", path);
    const operation = structuredClone(value) as Operation;
    const [required, optional] = NEEDS[operation.op];
    const missing = required.filter((name) => !Object.hasOwn(operation, name));
    const extra = Object.keys(operation).filter((name) => !["op", ...required, ...optional].includes(name));
    if (missing.length + extra.length > 0) throw new Invalid([`${path}: ${operation.op} uses only ${required.concat(optional).join(", ")}.`]);
    switch (operation.op) {
      case "setTitle":
        next = { ...next, title: operation.title };
        break;
      case "setText": {
        const { op, ...texts } = operation;
        assertTexts(texts, path);
        next = { ...report(op), ...texts };
        concluded ||= texts.finding !== undefined;
        break;
      }
      case "setCompare":
        next = { ...report(operation.op), compare: operation.compare };
        compare = operation.compare;
        for (const node of report(operation.op).nodes) if (node.type === "barList") touched.add(node.id);
        break;
      case "setParameters":
        report(operation.op);
        Object.assign(values, operation.values);
        break;
      case "putNode":
        next = { ...next, nodes: put(next.nodes as SurfaceNode[], operation.node, operation.after) } as SurfaceDefinition;
        touched.add(operation.node.id);
        break;
      case "removeNode":
        next = { ...next, nodes: remove(next.nodes as SurfaceNode[], operation.id, operation.op) } as SurfaceDefinition;
        break;
      case "putDataset":
        next = { ...report(operation.op), datasets: put(report(operation.op).datasets, operation.dataset) };
        datasets.add(operation.dataset.id);
        break;
      case "removeDataset":
        next = { ...report(operation.op), datasets: remove(report(operation.op).datasets, operation.id, operation.op) };
        break;
      case "putParameter":
        next = { ...report(operation.op), parameters: put(report(operation.op).parameters, operation.parameter) };
        break;
      case "removeParameter":
        next = { ...report(operation.op), parameters: remove(report(operation.op).parameters, operation.id, operation.op) };
        break;
    }
  });
  // Si cambian los datos de los que hablaba, la conclusion ya no se sostiene;
  // uno agregado no la toca. La misma, repetida, sigue atada a los valores con
  // que se escribio.
  if (next.kind === "report") {
    const { written, finding, ...rest } = next;
    const earlier = current.kind === "report" ? current : null;
    const changed = [...datasets].some((id) => earlier?.datasets.some((item) => item.id === id));
    const same = finding !== undefined && finding === earlier?.finding;
    if (concluded && !same) next = finding ? { ...rest, finding } : rest;
    else if (changed) next = concluded && finding ? { ...rest, finding, ...(written ? { written } : {}) } : rest;
  }
  const definition = validateDefinition(next, lexical);
  if (definition.kind === "report") {
    const wrong = Object.entries(values).flatMap(([id, value]) => {
      const parameter = definition.parameters.find((item) => item.id === id);
      return parameter ? (checkValue(parameter, value) ?? []) : [`setParameters: there is no parameter "${id}".`];
    });
    if (wrong.length > 0) throw new Invalid(wrong);
    for (const node of definition.nodes) {
      const used = node.type === "figures" ? node.items.map((item) => item.dataset) : "dataset" in node ? [node.dataset] : [];
      if (used.some((id) => datasets.has(id))) touched.add(node.id);
    }
  }
  const alive = new Set(definition.nodes.map((node) => node.id));
  return { definition, values, compare, touched: [...touched].filter((id) => alive.has(id)) };
}
