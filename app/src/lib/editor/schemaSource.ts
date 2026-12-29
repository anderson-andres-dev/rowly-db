import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { schemaCompletionSource, type SQLDialect } from "@codemirror/lang-sql";
import { syntaxTree } from "@codemirror/language";

// Tablas y columnas segun lo escrito antes del punto: lo resuelve lang-sql, que
// arma su indice comparando cada nombre con todos los demas. Con miles de tablas
// eso son cientos de ms, y lo hace con cada configuracion. Aqui solo recibe las
// tablas que la sentencia nombra; donde tocaria la lista entera de un schema
// recibe una marca, que se cambia por la lista ya preparada.

type Tables = Record<string, { self: Completion; children: readonly Completion[] }>;
export type CatalogSchema = Record<string, Tables>;

const MARK = "\u0001";
const MARKED = new RegExp(`^.?${MARK}(\\d+).?$`);

interface Prepared {
  names: string[];
  lists: Completion[][];
  // lang-sql parte los nombres con punto en niveles: esas van siempre.
  dotted: string[][];
}

const preparedSchemas = new WeakMap<CatalogSchema, Prepared>();

function prepare(schema: CatalogSchema): Prepared {
  const known = preparedSchemas.get(schema);
  if (known) return known;
  const names = Object.keys(schema);
  const prepared: Prepared = {
    names,
    lists: names.map((name) => Object.entries(schema[name]).flatMap(([table, { self }]) => (table.includes(".") ? [] : [self]))),
    dotted: names.map((name) => Object.keys(schema[name]).filter((table) => table.includes("."))),
  };
  preparedSchemas.set(schema, prepared);
  return prepared;
}

// Los nombres que aparecen en la sentencia, con comillas o sin ellas.
function mentioned(context: CompletionContext): Set<string> {
  let node = syntaxTree(context.state).resolveInner(context.pos, -1);
  while (node.name !== "Statement" && node.parent) node = node.parent;
  const text = context.state.sliceDoc(node.from, node.to);
  const names = new Set(text.match(/[\p{L}\p{N}_$#@]+/gu) ?? []);
  // Una comilla dentro de un texto desordena las parejas de la busqueda: los
  // que reconoce el arbol van tambien.
  syntaxTree(context.state).iterate({
    from: node.from,
    to: node.to,
    enter: (part) => {
      if (part.name === "QuotedIdentifier") names.add(context.state.sliceDoc(part.from + 1, part.to - 1));
    },
  });
  for (const quoted of text.matchAll(/`([^`]+)`|"([^"]+)"|\[([^\]]+)\]/g)) names.add(quoted[1] ?? quoted[2] ?? quoted[3]);
  return names;
}

const has = (tables: Tables | undefined, name: string) => !!tables && Object.prototype.hasOwnProperty.call(tables, name);

export function completeFromCatalog(
  context: CompletionContext,
  options: { dialect: SQLDialect; schema: CatalogSchema; defaultSchema?: string; defaultTable?: string },
): CompletionResult | null {
  const { dialect, schema, defaultSchema, defaultTable } = options;
  const { names, lists, dotted } = prepare(schema);
  const wanted = mentioned(context);
  if (defaultTable) wanted.add(defaultTable);

  const small: CatalogSchema = {};
  names.forEach((name, index) => {
    const tables: Tables = {};
    for (const table of [...wanted, ...dotted[index]]) if (has(schema[name], table)) tables[table] = schema[name][table];
    const mark = `${MARK}${index}`;
    tables[mark] = { self: { label: mark }, children: [] };
    small[name] = tables;
  });

  const known = defaultTable !== undefined && (defaultSchema ? has(schema[defaultSchema], defaultTable) : defaultTable in schema);
  const source = schemaCompletionSource({ dialect, schema: small, defaultSchema, defaultTable: known ? defaultTable : undefined });
  const result = source(context) as CompletionResult | null;
  if (!result) return null;

  const rest: Completion[] = [];
  const whole: { list: Completion[]; quotes: [string, string] | null }[] = [];
  for (const option of result.options) {
    const at = option.label.indexOf(MARK);
    const list = lists[Number(MARKED.exec(option.label)?.[1] ?? -1)];
    if (!list) {
      rest.push(option);
      continue;
    }
    // Dentro de comillas, lang-sql se las pone tambien a cada opcion.
    const quotes: [string, string] | null = at > 0 ? [option.label[0], option.label.at(-1)!] : null;
    whole.push({ list, quotes });
  }
  if (whole.length === 0) return result;
  // Una columna de la tabla del FROM gana a una tabla que se llame igual.
  const taken = new Set(rest.map((option) => option.label));
  for (const { list, quotes } of whole) {
    for (const option of list) {
      const shown = quotes ? { ...option, label: option.label.startsWith(quotes[0]) ? option.label : quotes[0] + option.label + quotes[1], apply: undefined } : option;
      if (!taken.has(shown.label)) rest.push(shown);
    }
  }
  return { ...result, options: rest };
}
