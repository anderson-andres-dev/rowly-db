// Comprueba lo que manda el agente antes de tocar nada: primero la forma
// (report_schema.json, el mismo que ve el agente), despues lo que un esquema no dice (que las referencias
// existan, que cada tipo traiga lo suyo). Devuelve todos los errores juntos,
// en ingles, porque los lee el modelo.
import type { SqlLexical } from "$lib/sqlStatements";
import { findParameters } from "$lib/workspace/parameters";
import { CATALOG } from "./charts/catalog";
import { checkDrawing } from "./drawing";
import { isMonth, monthsBetween } from "./periods";
import schemas from "../../../src-tauri/src/services/report_schema.json";
import {
  SCHEMA_VERSION,
  datasetsOf,
  type ChartNode,
  type ChartRole,
  type ExplanationDefinition,
  type ReportDefinition,
  type SurfaceDefinition,
  type SurfaceNode,
} from "./schema";

type Schema = {
  $ref?: string;
  type?: string | string[];
  enum?: string[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
  pattern?: string;
};
const SCHEMAS = schemas as unknown as Record<string, Schema>;
const MAX_ERRORS = 12;
const MAX_MONTHS = 36;

export class Invalid extends Error {
  // Los parametros cuyo valor ya no esta en la base, si eso es todo.
  constructor(readonly errors: string[], readonly gone: string[] = []) {
    super(errors.join("\n"));
  }
}

// Un salto de linea o un escape en un texto corto acabaria escrito en la
// terminal al señalar la pieza.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const MULTILINE = new Set(["sql", "svg", "code"]);

const MAX_TITLE = 60;

// Lo que se acepta del agente. El esquema admite mas porque los reportes
// guardados antes pueden traer textos mas largos.
const MAX_TEXT = { finding: 120, notes: 160 };

export function assertTexts(texts: { finding?: string; notes?: string }, path: string): void {
  const errors = (["finding", "notes"] as const)
    .filter((name) => (texts[name]?.length ?? 0) > MAX_TEXT[name])
    .map((name) => `${path}.${name}: over ${MAX_TEXT[name]} characters. The report presents the data: do not repeat or explain it.`);
  if (errors.length > 0) throw new Invalid(errors);
}

// Un titulo escrito por el usuario, dentro de lo que el esquema admite y sin
// partir un emoji por la mitad.
export function cleanTitle(text: string): string {
  let title = "";
  for (const char of text.replace(new RegExp(CONTROL, "g"), " ").trim()) {
    if (title.length + char.length > MAX_TITLE) break;
    title += char;
  }
  return title.trim();
}

function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function checkShape(value: unknown, given: Schema, path: string, errors: string[]): void {
  if (errors.length >= MAX_ERRORS) return;
  const schema = given.$ref ? SCHEMAS[given.$ref] : given;
  if (schema.enum && !schema.enum.includes(value as string)) {
    errors.push(`${path}: must be one of ${schema.enum.join(", ")}.`);
    return;
  }
  const types = schema.type === undefined ? null : [schema.type].flat();
  if (types && !types.includes(typeName(value))) {
    errors.push(`${path}: must be ${types.join(" or ")}.`);
    return;
  }
  if (typeof value === "string") {
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path}: over ${schema.maxLength} characters.`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${path}: does not match ${schema.pattern}.`);
    if (!MULTILINE.has(path.split(".").at(-1)!) && CONTROL.test(value)) errors.push(`${path}: control characters are not allowed.`);
  } else if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) errors.push(`${path}: needs at least ${schema.minItems}.`);
    if (value.length > (schema.maxItems ?? Infinity)) {
      errors.push(`${path}: at most ${schema.maxItems}.`);
      return;
    }
    if (schema.items) value.forEach((item, index) => checkShape(item, schema.items!, `${path}[${index}]`, errors));
  } else if (value !== null && typeof value === "object") {
    for (const name of schema.required ?? []) if (!Object.hasOwn(value, name)) errors.push(`${path}: "${name}" is missing.`);
    for (const [name, field] of Object.entries(value)) {
      const known = schema.properties && Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined;
      if (known) checkShape(field, known, `${path}.${name}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}: unknown property "${name}".`);
      else if (typeof schema.additionalProperties === "object") checkShape(field, schema.additionalProperties, `${path}.${name}`, errors);
    }
  }
}

export function assertShape(value: unknown, schema: string, path: string): void {
  const errors: string[] = [];
  checkShape(value, SCHEMAS[schema], path, errors);
  if (errors.length > 0) throw new Invalid(errors);
}

// Lo que lleva cada tipo ademas de id, type y label: [obligatorio, opcional].
const FIELDS: Record<SurfaceNode["type"], [string[], string[]]> = {
  chart: [["kind", "dataset"], ["fields", "columns", "unit", "parameter"]],
  metric: [["dataset"], ["value", "aggregate", "unit"]],
  figures: [["items"], []],
  barList: [["dataset", "category", "value"], ["unit"]],
  stackedBar: [["dataset", "category", "value"], ["unit"]],
  lineChart: [["dataset", "x", "value"], ["unit", "parameter"]],
  ideaSteps: [["title", "evidence", "steps"], ["tabId"]],
  querySteps: [["tabId", "steps"], []],
  drawing: [["svg", "alt"], ["evidence", "tabId"]],
};

// Que columnas hacen cada papel depende del grafico (charts/catalog.ts).
function checkChart(node: ChartNode, path: string, errors: string[]) {
  const spec = CATALOG[node.kind];
  const given = Object.keys(node.fields ?? {}) as ChartRole[];
  const wide = !!node.columns;
  if (wide && !spec.columns) errors.push(`${path}: ${node.kind} does not take "columns".`);
  if (wide && spec.columns && node.columns!.length < spec.columns.min) errors.push(`${path}: ${node.kind} needs at least ${spec.columns.min} columns.`);
  if (!wide && spec.columns?.required) errors.push(`${path}: ${node.kind} needs "columns" (at least ${spec.columns.min}).`);
  // columns reemplaza a value y series; donde son obligatorias, series agrupa.
  const replaced = wide && spec.columns && !spec.columns.required ? ["value", "series"] : [];
  for (const role of spec.needs) {
    if (!given.includes(role) && !replaced.includes(role)) errors.push(`${path}.fields: ${node.kind} needs "${role}".`);
  }
  for (const role of given) {
    if (replaced.includes(role)) errors.push(`${path}.fields: use "${role}" or "columns", not both.`);
    else if (!spec.needs.includes(role) && !spec.takes.includes(role)) errors.push(`${path}.fields: ${node.kind} does not use "${role}".`);
  }
  // Varias series salen de series o de columns.
  if (spec.columns && spec.columns.min > 1 && !wide && !given.includes("series")) errors.push(`${path}: ${node.kind} compares series: give fields.series or "columns".`);
  if (node.parameter !== undefined && !spec.months) errors.push(`${path}: ${node.kind} has no months to pick: omit "parameter".`);
}

function checkNode(node: SurfaceNode, path: string, errors: string[], report = false) {
  const [required, optional] = FIELDS[node.type];
  for (const name of required) if (!Object.hasOwn(node, name)) errors.push(`${path}: ${node.type} needs "${name}".`);
  for (const name of Object.keys(node)) {
    if (!["id", "type", "label", ...required, ...optional, ...(report ? ["width", "caption"] : [])].includes(name)) errors.push(`${path}: ${node.type} does not use "${name}".`);
  }
  if (errors.length > 0) return;
  const measures = node.type === "metric" ? [node] : node.type === "figures" ? node.items : [];
  for (const measure of measures) {
    if (measure.aggregate !== "count" && !measure.value) errors.push(`${path}: "value" is missing (only aggregate "count" can omit it).`);
  }
  if (node.type === "chart") checkChart(node, path, errors);
  if (node.type === "ideaSteps") {
    if (node.steps.length > 5) errors.push(`${path}.steps: at most 5 in ideaSteps.`);
    if (node.steps.some((step) => !step.icon || "code" in step)) errors.push(`${path}.steps: each one needs an icon and no code.`);
  }
  if (node.type === "querySteps" && node.steps.some((step) => !step.code || "icon" in step)) {
    errors.push(`${path}.steps: each one needs code and no icon.`);
  }
  if (node.type === "drawing") errors.push(...checkDrawing(node.svg).map((problem) => `${path}.svg: ${problem}`));
}

function unique(items: { id: string }[], path: string, errors: string[]) {
  const seen = new Set<string>();
  for (const { id } of items) {
    if (seen.has(id)) errors.push(`${path}: the id "${id}" is repeated.`);
    seen.add(id);
  }
}

// Los nombres que un parametro pone al alcance del SQL.
export function boundNames(parameter: { id: string; type: string }): string[] {
  return parameter.type === "month" ? [`${parameter.id}_from`, `${parameter.id}_to`] : [parameter.id];
}

// Los `:nombre` de una consulta, con las reglas del motor.
export function usedNames(sql: string, lexical: SqlLexical): Set<string> {
  return new Set(findParameters(sql, lexical).map((found) => found.name));
}

function checkReport(report: ReportDefinition, lexical: SqlLexical, errors: string[]) {
  unique(report.parameters, "parameters", errors);
  unique(report.datasets, "datasets", errors);
  unique(report.nodes, "nodes", errors);
  const datasets = new Map(report.datasets.map((item) => [item.id, item]));
  const names = report.parameters.flatMap(boundNames);
  if (new Set(names).size !== names.length) errors.push("parameters: two of them give the same :name.");

  for (const parameter of report.parameters) {
    const path = `parameters.${parameter.id}`;
    if (parameter.type === "month") {
      for (const name of ["from", "to", "value"] as const) {
        if (typeof parameter[name] !== "string" || !isMonth(parameter[name])) errors.push(`${path}: month needs "${name}" as 2026-01.`);
      }
      if ("options" in parameter || "optionsFrom" in parameter) errors.push(`${path}: a month has no options.`);
      if (errors.length > 0) continue;
      if (parameter.to < parameter.from || monthsBetween(parameter.from, parameter.to).length > MAX_MONTHS) {
        errors.push(`${path}: from and to must span 1 to ${MAX_MONTHS} months.`);
      } else if (parameter.value < parameter.from || parameter.value > parameter.to) errors.push(`${path}: value is outside from and to.`);
      continue;
    }
    if ("from" in parameter || "to" in parameter) errors.push(`${path}: a choice has no from or to.`);
    if (!!parameter.options === !!parameter.optionsFrom) errors.push(`${path}: choice needs either options or optionsFrom.`);
    if (parameter.options && parameter.value !== undefined && !parameter.options.includes(parameter.value)) {
      errors.push(`${path}: value is not one of its options.`);
    }
    if (parameter.optionsFrom) {
      const source = datasets.get(parameter.optionsFrom.dataset);
      if (!source) errors.push(`${path}: there is no dataset "${parameter.optionsFrom.dataset}".`);
      else if (usedNames(source.sql, lexical).size > 0) errors.push(`${path}: the dataset of its options cannot use parameters.`);
    }
  }

  for (const dataset of report.datasets) {
    for (const name of usedNames(dataset.sql, lexical)) {
      if (!names.includes(name)) errors.push(`datasets.${dataset.id}: no parameter gives :${name}. Available: ${names.map((item) => `:${item}`).join(", ") || "none"}.`);
    }
  }
  const month = report.parameters.filter((item) => item.type === "month");
  if (month.length > 1) errors.push("parameters: only one month.");
  if (report.compare !== undefined && month.length === 0) errors.push("compare: needs a month parameter.");
  for (const node of report.nodes) {
    checkNode(node, `nodes.${node.id}`, errors, true);
    for (const id of errors.length > 0 ? [] : datasetsOf(node)) if (!datasets.has(id)) errors.push(`nodes.${node.id}: there is no dataset "${id}".`);
    if ((node.type === "lineChart" || node.type === "chart") && node.parameter && !month.some((item) => item.id === node.parameter)) {
      errors.push(`nodes.${node.id}: "${node.parameter}" is not a month parameter.`);
    }
  }
  if (report.nodes.filter((node) => node.type === "metric").length > 1) errors.push("nodes: one metric; the others go in figures.");
}

function checkExplanation(explanation: ExplanationDefinition, errors: string[]) {
  unique(explanation.nodes, "nodes", errors);
  for (const node of explanation.nodes) {
    checkNode(node, `nodes.${node.id}`, errors);
    if (node.type === "drawing" && !node.evidence) errors.push(`nodes.${node.id}: a drawing that explains needs "evidence".`);
  }
}

// La definicion completa, ya con su sobre. Lanza Invalid.
export function validateDefinition(definition: SurfaceDefinition, lexical: SqlLexical): SurfaceDefinition {
  const { schemaVersion, kind, ...content } = definition;
  if (schemaVersion !== SCHEMA_VERSION) throw new Invalid([`schemaVersion: this Rowly DB reads version ${SCHEMA_VERSION}.`]);
  if (kind !== "report" && kind !== "explanation") throw new Invalid(["kind: must be report or explanation."]);
  assertShape(content, kind, "definition");
  const errors: string[] = [];
  if (definition.kind === "report") checkReport(definition, lexical, errors);
  else checkExplanation(definition, errors);
  if (errors.length > 0) throw new Invalid(errors.slice(0, MAX_ERRORS));
  return definition;
}

// Lo que manda el agente al crear, sin sobre.
export function readDefinition(kind: SurfaceDefinition["kind"], content: unknown, lexical: SqlLexical): SurfaceDefinition {
  assertShape(content, kind, "definition");
  const body = structuredClone(content) as object;
  if (kind === "report") assertTexts(body, "definition");
  return validateDefinition({ schemaVersion: SCHEMA_VERSION, kind, ...(kind === "report" ? { parameters: [] } : {}), ...body } as SurfaceDefinition, lexical);
}
