import { previewOf, type PaintedRow, type SqlCompletion } from "$lib/editor/completionDisplay";
import { commentAwareWrap } from "$lib/editor/commentHighlight";
import { completeFromCatalog, type CatalogSchema } from "$lib/editor/schemaSource";
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { keywordCompletionSource, SQLDialect } from "@codemirror/lang-sql";
import { foldNodeProp } from "@codemirror/language";
import { catalogTable, EMPTY_TABLE_INDEX, resolveTable, type TableEntry, type TableIndex } from "$lib/editor/tableIndex";
import { columnsWithFrom, cteTables, enumValues, fixedTable, groupByOptions, insertOptions, orderByOptions, starOption, valueOptions } from "$lib/editor/completionExtras";
import type { CatalogTable, DatabaseExplorer, RelationKind, SchemaObjects } from "$lib/types";
import { boostFor, recordUsage, usageRevision } from "$lib/usageStats";
import { classifyContext, sqlTokens } from "$lib/editor/context";
import { statementTextAt } from "$lib/editor/statementIndex";
import { aliasFor, relationRef, statementRelations, takenNames, type StatementRelation } from "$lib/editor/relations";
import {
  buildFkIndex,
  columnPieces,
  conditionPieces,
  conditionText,
  pieceText,
  fitsUsing,
  joinConditions,
  tableKey,
  usingPieces,
  visibleScope,
  type FkIndex,
  type JoinCondition,
  type JoinRules,
  type JoinSide,
  type Piece,
} from "$lib/editor/joinConditions";
import { translate, type MessageKey } from "$lib/i18n";
import { isColumn, refineOptions, type RefineContext } from "$lib/editor/completionRefine";
import { completionPolicy, type CompletionPolicy } from "$lib/editor/completionPolicy";
import { standardSql, type SqlProfile } from "$lib/engines";
import type { SqlLexical } from "$lib/sqlStatements";
import { buildCatalogCompletions, catalogPosition, prefixStartForNames } from "$lib/editor/catalogCompletions";

// @codemirror/lang-sql pliega cada "Statement" de nivel superior desde
// min(inicio + 100, fin de su primera linea) hasta su fin. Con una consulta
// escrita a mano cuya primera linea es solo "SELECT" (formato habitual, ej.
// DataGrip), ese min() cae en el fin de la linea 1 - dejando TODA la
// sentencia como una unica region plegable anclada ahi (chevron en la
// linea 1, la consulta entera "colapsable" como si fuera una sola linea).
// Se anula solo el fold de Statement via configureLanguage (BlockComment
// se preserva), sin tocar basicSetup ni foldGutter/foldKeymap.
const NO_STATEMENT_FOLD = foldNodeProp.add({ Statement: () => null });
const dialectCache = new WeakMap<SqlProfile, SQLDialect>();
const bodyDialectCache = new WeakMap<SqlProfile, SQLDialect>();

// El dialecto del editor para el SQL de un motor (o el estandar), con lo de
// la app encima: los comentarios como los lee el motor (editor/commentHighlight.ts)
// y la barra invertida como su `lexical`, que sigue el modo de la sesion
// (engineForContext): lang-sql no la lee como escape en MySQL/MariaDB.
// `openBodies`: lo que va entre $$ se lee como SQL y no como un texto (el
// cuerpo de una rutina en su pestaña).
export function dialectFor(engine: SqlProfile, openBodies = false): SQLDialect {
  if (openBodies && !engine.editorDialect.spec.doubleDollarQuotedStrings) openBodies = false;
  const cache = openBodies ? bodyDialectCache : dialectCache;
  const cached = cache.get(engine);
  if (cached) return cached;
  const { spec } = engine.editorDialect;
  const base =
    !openBodies && !!spec.backslashEscapes === engine.lexical.backslashEscapes
      ? engine.editorDialect
      : SQLDialect.define({ ...spec, backslashEscapes: engine.lexical.backslashEscapes, ...(openBodies && { doubleDollarQuotedStrings: false }) });
  const wrap = commentAwareWrap(engine.lexical, base.language.parser);
  const configured = base.configureLanguage({ props: [NO_STATEMENT_FOLD], ...(wrap ? { wrap } : {}) });
  cache.set(engine, configured);
  return configured;
}

// Inserta `text` (el nombre como lo escribe el motor, con comillas si las
// necesita) y cuenta el uso. La etiqueta que se ve y se filtra sigue siendo
// el nombre tal cual.
function applyAndRecord(key: string, text: string): NonNullable<Completion["apply"]> {
  return (view, _completion, from, to) => {
    recordUsage(key);
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.complete" });
  };
}

// Traduce relaciones y columnas al SQLNamespace que espera
// @codemirror/lang-sql, para que el completado de tablas/columnas y la
// resolucion de "alias.columna" los resuelva la libreria en vez de
// reinventarlo en Rust. Tambien arma el indice de FK (ver buildFkIndex) que
// alimenta el completado de JOIN.
//
// Ojo: completeFromSchema (la funcion de la libreria que resuelve esto) NO
// distingue clausulas SQL (FROM vs WHERE vs SELECT) - solo resuelve rutas
// con punto ("alias.columna"). Sin punto, siempre devuelve el nivel
// superior (todas las tablas), sin importar si estas despues de FROM o de
// WHERE. Por eso extractDefaultTable() existe: detecta la tabla del FROM
// actual con un heuristico de texto y se pasa como defaultTable a
// buildCompletionSource(), que si mezcla las columnas de esa tabla puntual
// en el nivel superior.
//
// La restriccion por clausula en si (nada de tablas sueltas en "SELECT *
// fro|", nada de catalogo al inicio de sentencia, WHERE priorizado justo
// despues de un FROM completo) la resuelve editor/context.ts +
// editor/completionPolicy.ts, consumidos aca mismo en buildCompletionSource.
//
// `defaultSchema`: el de la conexion (current_schema: search_path en
// Postgres, la base elegida en MySQL). Sus relaciones van sin prefijo; las de
// los demas schemas, calificadas. `engine` decide cuando un nombre necesita
// comillas al insertarlo.
export function buildSqlSchema(
  tables: CatalogTable[],
  options: { defaultSchema?: string; engine?: SqlProfile; explorerSchemas?: readonly SchemaObjects[]; availableSchemas?: readonly string[] } = {},
): {
  schema: CatalogSchema;
  defaultSchema?: string;
  fkIndex: FkIndex;
  tableIndex: TableIndex;
} {
  const engine = options.engine ?? standardSql;
  const schema: Record<string, Record<string, { self: Completion; children: Completion[] }>> = {};
  const schemaNames = new Set<string>();
  const byKey = new Map<string, TableEntry>();
  const byName = new Map<string, TableEntry[]>();

  for (const name of options.availableSchemas ?? []) {
    schemaNames.add(name);
    schema[name] ??= {};
  }

  const kinds = new Map((options.explorerSchemas ?? []).flatMap((objects) =>
    objects.tables.map((relation) => [tableKey(objects.schema, relation.name), relation.kind] as const),
  ));
  const relations: (CatalogTable & { kind: RelationKind })[] = tables.map((table) => ({
    ...table,
    kind: kinds.get(tableKey(table.schema, table.name)) ?? "table",
  }));
  const known = new Set(tables.map((table) => tableKey(table.schema, table.name)));
  for (const objects of options.explorerSchemas ?? []) {
    schemaNames.add(objects.schema);
    schema[objects.schema] ??= {};
    for (const relation of objects.tables) {
      const key = tableKey(objects.schema, relation.name);
      if (known.has(key)) continue;
      known.add(key);
      relations.push({
        schema: objects.schema,
        name: relation.name,
        kind: relation.kind,
        columns: relation.columns,
        foreignKeys: relation.foreignKeys,
      });
    }
  }

  for (const table of relations) {
    schemaNames.add(table.schema);
    schema[table.schema] ??= {};
    // "type" distingue PK/FK (icono propio en el tooltip de autocompletado,
    // ver sqlEditorIcons.css) del resto de columnas - mismo criterio que
    // ColumnCatalogInfo en Workspace.svelte para el grid de resultados.
    const fkColumns = new Set(table.foreignKeys.map((fk) => fk.column.toLowerCase()));
    const self: SqlCompletion = {
      label: table.name,
      type: table.kind,
      origin: table.schema,
      boost: boostFor(`table:${table.name}`),
      apply: applyAndRecord(`table:${table.name}`, engine.identifier(table.name)),
    };
    schema[table.schema][table.name] = {
      self,
      children: table.columns.map((column, index): SqlCompletion => ({
        label: column.name,
        type: column.isPrimaryKey ? "column-pk" : fkColumns.has(column.name.toLowerCase()) ? "column-fk" : "column",
        origin: table.name,
        // Los valores de un ENUM se ofrecen al compararlo, no caben aqui.
        detail: column.dataType.replace(/^(enum|set)\s*\(.*$/is, "$1"),
        insert: engine.identifier(column.name),
        values: enumValues(column.dataType),
        // A igual prioridad, en el orden de la tabla.
        sortText: String(index).padStart(4, "0"),
        boost: boostFor(`column:${table.name}.${column.name}`),
        apply: applyAndRecord(`column:${table.name}.${column.name}`, engine.identifier(column.name)),
      })),
    };
    const entry: TableEntry = { schema: table.schema, name: table.name, kind: table.kind, columns: schema[table.schema][table.name].children };
    byKey.set(tableKey(table.schema, table.name), entry);
    byName.set(table.name.toLowerCase(), [...(byName.get(table.name.toLowerCase()) ?? []), entry]);
  }

  // El de la conexion; sin el, el unico que haya. Aplanarlo evita escribir
  // "core.tabla" para lo de todos los dias.
  const defaultSchema =
    options.defaultSchema && schemaNames.has(options.defaultSchema)
      ? options.defaultSchema
      : schemaNames.size === 1
        ? [...schemaNames][0]
        : undefined;
  return { schema, defaultSchema, fkIndex: buildFkIndex(relations), tableIndex: { byKey, byName, defaultSchema } };
}

// Lo del catalogo de una conexion, armado una vez para todos sus editores. Se
// rearma con otro catalogo o motor, o si cambio lo mas usado, que ordena la lista.
export function sharedCatalog(explorer: DatabaseExplorer | null, tables: CatalogTable[], engine: SqlProfile) {
  const revision = usageRevision();
  const known = shared.get(tables);
  if (known && known.explorer === explorer && known.engine === engine && known.revision === revision) return known.value;
  const defaultSchema = explorer?.defaultSchema;
  const schemas = explorer?.schemas ?? [];
  const value = {
    schema: buildSqlSchema(tables, { defaultSchema, engine, explorerSchemas: schemas, availableSchemas: explorer?.availableSchemas ?? [] }),
    completions: buildCatalogCompletions(schemas, engine, defaultSchema),
  };
  shared.set(tables, { explorer, engine, revision, value });
  return value;
}

type SharedCatalog = { schema: ReturnType<typeof buildSqlSchema>; completions: ReturnType<typeof buildCatalogCompletions> };
const shared = new WeakMap<CatalogTable[], { explorer: DatabaseExplorer | null; engine: SqlProfile; revision: number; value: SharedCatalog }>();

// Mismo patron de "nombre de tabla (con schema opcional) + alias opcional"
// en ambas — duplicado en vez de compartido via un string armado a mano
// (concatenar el .source de un regex con comillas/backtick adentro es
// mucho mas facil de romper por un escape mal puesto que de leer).
const FROM_CONTEXT =
  /\bfrom\s+["'`[]?([a-zA-Z_]\w*)(?:["'`\]])?(?:\.["'`[]?([a-zA-Z_]\w*))?(?:\s+(?:as\s+)?([a-zA-Z_]\w*))?/i;
const JOIN_CONTEXT =
  /\bjoin\s+["'`[]?([a-zA-Z_]\w*)(?:["'`\]])?(?:\.["'`[]?([a-zA-Z_]\w*))?(?:\s+(?:as\s+)?([a-zA-Z_]\w*))?/gi;

const RESERVED_AFTER_FROM = new Set([
  "where",
  "join",
  "inner",
  "left",
  "right",
  "full",
  "cross",
  "on",
  "group",
  "order",
  "having",
  "limit",
  "union",
  "as",
]);

// La sentencia SQL completa que contiene `cursor` (separadas por ";"), no
// solo lo anterior al cursor: mientras se escribe la lista de SELECT antes
// de haber llegado al FROM, este todavia esta "adelante" del cursor, y un
// heuristico que solo mira hacia atras nunca lo encontraria.
function currentStatement(doc: string, cursor: number): string {
  const start = doc.lastIndexOf(";", Math.max(0, cursor - 1)) + 1;
  const nextSemicolon = doc.indexOf(";", cursor);
  const end = nextSemicolon === -1 ? doc.length : nextSemicolon;
  return doc.slice(start, end);
}

function toRelation(match: RegExpExecArray): { table: string; alias?: string } {
  const table = match[2] ?? match[1];
  const alias = match[3];
  const validAlias = alias && !RESERVED_AFTER_FROM.has(alias.toLowerCase()) ? alias : undefined;
  return { table, alias: validAlias };
}

// Heuristico de texto (no un parser real, ver comentario de arriba): la
// primera tabla que aparece despues de un FROM en la sentencia donde esta
// el cursor (sin el prefijo de schema si vino calificada), junto con su
// alias si tiene uno valido. Alcanza para el caso comun de un FROM con una
// sola tabla; para JOINs ver extractFromTables().
export function extractFromContext(doc: string, cursor: number): { table: string; alias?: string } | undefined {
  const match = FROM_CONTEXT.exec(currentStatement(doc, cursor));
  return match ? toRelation(match) : undefined;
}

export function extractDefaultTable(doc: string, cursor: number): string | undefined {
  return extractFromContext(doc, cursor)?.table;
}

// Como extractFromContext, pero incluye ademas cada tabla de un JOIN de la
// misma sentencia (con su propio alias si tiene) — para sugerir columnas
// sin calificar de TODAS las tablas involucradas, no solo la del FROM.
export function extractFromTables(doc: string, cursor: number): { table: string; alias?: string }[] {
  const statement = currentStatement(doc, cursor);
  const relations: { table: string; alias?: string }[] = [];

  const fromMatch = FROM_CONTEXT.exec(statement);
  if (!fromMatch) return relations;
  relations.push(toRelation(fromMatch));

  JOIN_CONTEXT.lastIndex = 0;
  let joinMatch: RegExpExecArray | null;
  while ((joinMatch = JOIN_CONTEXT.exec(statement))) {
    relations.push(toRelation(joinMatch));
  }
  return relations;
}

// Busca una tabla por nombre (sin importar mayus/minus) dentro del
// SQLNamespace armado por buildSqlSchema. Si hay un unico schema (caso
// normal, ver comentario de buildSqlSchema) busca solo ahi; si no, recorre
// todos los niveles top-level. Devuelve el nombre real del schema/tabla (con
// el casing que vino del catalogo, no el del texto escrito) junto con sus
// columnas.
function findTableEntry(
  schema: CatalogSchema,
  defaultSchema: string | undefined,
  tableName: string,
): { schemaName: string; tableName: string; children: Completion[] } | undefined {
  const target = tableName.toLowerCase();
  const roots = defaultSchema ? [defaultSchema] : Object.keys(schema as Record<string, unknown>);

  for (const schemaName of roots) {
    const level = (schema as Record<string, unknown>)[schemaName];
    if (!level || typeof level !== "object") continue;

    for (const [name, entry] of Object.entries(level as Record<string, unknown>)) {
      if (name.toLowerCase() !== target) continue;
      const children = (entry as { children?: readonly (Completion | string)[] } | undefined)?.children;
      if (!children) continue;
      return {
        schemaName,
        tableName: name,
        children: children.filter((child): child is Completion => typeof child !== "string"),
      };
    }
  }

  return undefined;
}

// Resuelve una palabra del editor (p.ej. lo que hay bajo el cursor con
// Ctrl/Cmd sostenido) contra el catalogo: si coincide con una tabla
// conocida, devuelve su schema/nombre reales para pedirle al backend su
// definicion (ver sqlDefinitionLink.ts). undefined si la palabra no es una
// tabla del catalogo activo - esa es la señal de "no aplica" que usa el
// enlace tipo Ctrl+clic (no confundir con un error de acceso, que es un
// fallo real del backend al pedir la definicion).
export function resolveCatalogTable(
  schema: CatalogSchema,
  defaultSchema: string | undefined,
  word: string,
): { schema: string; table: string } | undefined {
  const entry = findTableEntry(schema, defaultSchema, word);
  return entry ? { schema: entry.schemaName, table: entry.tableName } : undefined;
}

// --- Completado inteligente -------------
//
// Todo sale del texto de la sentencia actual (statementTextAt) y del
// catalogo ya cargado: el JOIN completo con alias y condicion, el alias al
// elegir una tabla, las condiciones del ON y las columnas calificadas cuando
// su nombre existe en mas de una tabla de la sentencia.

// Con una sentencia enorme (un INSERT de varios MB) no se analizan sus
// relaciones en cada tecla.
const MAX_SMART_STATEMENT = 128 * 1024;

export interface SmartEnv extends JoinRules {
  lexical: SqlLexical;
  tableIndex: TableIndex;
  defaultSchema?: string;
  reserved: ReadonlySet<string>;
}

export interface StatementInfo {
  // Las que se pueden nombrar desde el cursor.
  relations: StatementRelation[];
  // Las del SELECT del cursor escritas antes de el: con las que se une una
  // tabla nueva.
  before: StatementRelation[];
  // Todas las de antes estan en el catalogo: se sabe que columnas hay.
  known: boolean;
  // El SELECT del cursor, sin la palabra que se escribe, y donde empieza ella.
  scope: string;
  wordFrom: number;
  taken: Set<string>;
  isQuery: boolean;
}

const reservedCache = new WeakMap<SQLDialect, ReadonlySet<string>>();

// Las palabras clave del dialecto: un alias igual a una rompe la consulta.
function reservedWords(dialect: SQLDialect): ReadonlySet<string> {
  let words = reservedCache.get(dialect);
  if (!words) {
    words = new Set((dialect.spec.keywords ?? "").toLowerCase().split(/\s+/).filter(Boolean));
    reservedCache.set(dialect, words);
  }
  return words;
}

// Las relaciones de la sentencia sin la palabra que se esta escribiendo (si
// no, "FROM a jo|" veria "jo" como alias de "a").
function statementInfo(env: SmartEnv, text: string, word: { from: number; to: number }): StatementInfo {
  const masked = text.slice(0, word.from) + " ".repeat(word.to - word.from) + text.slice(word.to);
  const { relations } = statementRelations(visibleScope(masked, word.from, env.lexical, false), env.lexical);
  const all = statementRelations(masked, env.lexical);
  const scope = visibleScope(masked, word.from, env.lexical, true);
  const { relations: before, aliases } = statementRelations(scope.slice(0, word.from), env.lexical);
  const named = before.filter((relation) => relation.alias).length;
  return {
    relations,
    before,
    known: aliases.length === named && before.every((relation) => resolveTable(env.tableIndex, relation, env.nameMatches)),
    scope,
    wordFrom: word.from,
    taken: takenNames(all.relations, all.aliases),
    isQuery: /^\s*(select|with)\b/i.test(text),
  };
}

// El nombre para escribir una tabla: con su schema solo si no es el de la
// conexion, y cada parte con comillas si el motor las necesita.
export function writtenName(env: SmartEnv, table: string, schema?: string): string {
  const entry = catalogTable(env.tableIndex, table, schema);
  if (!entry) return schema && env.defaultSchema && schema !== env.defaultSchema ? `${env.identifier(schema)}.${env.identifier(table)}` : env.identifier(table);
  const name = env.identifier(entry.name);
  return env.defaultSchema && entry.schema === env.defaultSchema ? name : `${env.identifier(entry.schema)}.${name}`;
}

// Una opcion de JOIN: se ve y se inserta `text`, pero se busca solo por
// `match`, con lo que empieza. CodeMirror resta puntos por el largo de lo que
// compara: con la condicion entera, las mas cortas taparian a las mejores.
// `shown`: la fila, si no es el texto entero (completionDisplay.ts).
function joinOption(match: string, parts: Piece[][], detail: string, boost: number, table: string, shown?: PaintedRow): SqlCompletion {
  const text = parts.map(pieceText).join(" ");
  return {
    label: match,
    displayLabel: text,
    type: "join",
    detail,
    boost,
    row: shown ?? { left: parts.flatMap((part, index) => (index > 0 ? [{ text: " " }, ...part] : part)) },
    ...(shown ? { info: () => previewOf(parts) } : {}),
    apply: (view, _completion, from, to) => {
      recordUsage(`table:${table}`);
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.complete" });
    },
  };
}

const ON: Piece = { text: "ON", role: "keyword" };
const SPACE: Piece = { text: " " };
const qualified = (qualifier: string, name: string, role: "table" | "column"): Piece[] => [
  { text: qualifier, role: "qualifier" },
  { text: ".", role: "punctuation" },
  { text: name, role },
];

// Lo buscado esta al principio de lo que se ve: se marca en el mismo sitio.
const sameMatch: NonNullable<CompletionResult["getMatch"]> = (_completion, matched) => matched ?? [];

function sideOf(env: SmartEnv, relation: StatementRelation): JoinSide | undefined {
  const entry = resolveTable(env.tableIndex, relation, env.nameMatches);
  return entry && { ref: relationRef(relation), schema: entry.schema, name: entry.name, columns: entry.columns, using: relation.using ?? [] };
}

const isSide = (side: JoinSide | undefined): side is JoinSide => side !== undefined;

// Las columnas que ya se nombraron desde el FROM hasta el cursor
// (`o.user_id`), en minusculas y sin comillas.
function namedColumns(env: SmartEnv, info: StatementInfo): Set<string> {
  const named = new Set<string>();
  const tokens = sqlTokens(info.scope, env.lexical, info.wordFrom);
  for (let i = 2; i < tokens.length; i += 1) {
    if (tokens[i - 1].kind !== "dot" || tokens[i - 2].from <= info.before[0].from) continue;
    named.add(`${tokens[i - 2].text}.${tokens[i].text}`.toLowerCase());
  }
  return named;
}

// `JOIN tabla alias ON a.col = alias.col`, una opcion por clave foranea entre
// una tabla ya escrita y otra; si las columnas se llaman igual, tambien con
// USING. Con `withKeyword`, se esta escribiendo la palabra JOIN; sin ella, ya
// esta escrita y falta la tabla. Las de la tabla mas reciente de la sentencia
// van primero, despues por uso.
function joinOptions(env: SmartEnv, info: StatementInfo, withKeyword: boolean): Completion[] {
  if (info.before.length === 0) return [];
  const sides = info.before.map((relation) => sideOf(env, relation));
  const earlier = sides.filter(isSide);
  const present = new Set(earlier.map((side) => tableKey(side.schema, side.name)));
  const named = namedColumns(env, info);
  const options = new Map<string, Completion>();
  sides.forEach((origin, index) => {
    if (!origin) return;
    const originKey = tableKey(origin.schema, origin.name);
    for (const { schema, table, pairs, referenced } of env.fkIndex.get(originKey) ?? []) {
      const targetKey = tableKey(schema, table);
      // Una tabla que ya esta solo vuelve consigo misma o por otra clave que
      // todavia no se uso (orders.created_by, con users ya unida por user_id).
      if (present.has(targetKey) && targetKey !== originKey) {
        const ref = origin.ref.replace(/^\W|\W$/g, "");
        const used = pairs.some(
          ({ own }) =>
            named.has(`${ref}.${own}`.toLowerCase()) ||
            earlier.some((side) => side.using.some((column) => env.nameMatches(own, true, column))),
        );
        if (!referenced || used) continue;
      }
      const alias = aliasFor(table, info.taken, env.reserved);
      if (!alias && present.has(targetKey)) continue;
      const condition: JoinCondition = {
        source: "fk",
        origin,
        pairs: pairs.map(({ own, other }) => ({ origin: own, target: other })),
        originFirst: !referenced,
      };
      const name = writtenName(env, table, schema);
      const head: Piece[] = [
        ...(withKeyword ? [{ text: "JOIN", role: "keyword" } as const, SPACE] : []),
        { text: name, role: "table" },
        ...(alias ? [SPACE, { text: alias, role: "qualifier" } as const] : []),
      ];
      // Con la palabra JOIN a medio escribir, por debajo de la keyword sola
      // (que queda primera); despues de JOIN, por encima de las tablas
      // sueltas.
      const boost = (withKeyword ? 4 : 20) + (index === sides.length - 1 ? 3 : 0) + boostFor(`table:${table}`);
      const using = info.known ? usingPieces(env, earlier, condition) : undefined;
      const push = (clause: Piece[], rank: number) => {
        const label = `${pieceText(head)} ${pieceText(clause)}`;
        const right = [clause[0], SPACE, ...columnPieces(env, condition)];
        if (!options.has(label)) options.set(label, joinOption(withKeyword ? "JOIN" : name, [head, clause], "FK", rank, table, { left: head, right }));
      };
      push([ON, SPACE, ...conditionPieces(env, condition, alias ?? env.identifier(table))], boost);
      // Los USING, debajo de todos los ON.
      if (using) push(using, boost - 10);
    }
  });
  return [...options.values()];
}

// La ultima tabla de la sentencia, si no hay ninguna foreign key desde ella ni
// hacia ella: por eso no salen los JOIN completos.
function unrelated(env: SmartEnv, info: StatementInfo): string | undefined {
  const entry = resolveTable(env.tableIndex, info.before[info.before.length - 1], env.nameMatches);
  return entry && !env.fkIndex.has(tableKey(entry.schema, entry.name)) ? entry.name : undefined;
}

// Palabras que, justo despues de la tabla, dicen que ya tiene alias.
const ALIAS_AFTER = /^\s+(?:as\s+)?([A-Za-z_][A-Za-z0-9_]*)/i;

// Una tabla elegida en un JOIN: con su alias (si la sentencia es una consulta
// y la tabla no tiene ya uno escrito), que se ve a la derecha. En el FROM
// nunca: ahi lo pone quien escribe. Solo se agrega al elegir la sugerencia:
// una tabla escrita a mano nunca se toca, y un alias que se borra no vuelve.
// `table`: el nombre del que sale el alias; `text`: como se inserta.
function withAlias(
  option: Completion,
  env: SmartEnv,
  info: StatementInfo,
  table = option.label,
  text = env.identifier(table),
): Completion {
  const alias = aliasFor(table, info.taken, env.reserved);
  if (!alias) return option;
  return {
    ...option,
    detail: alias,
    apply: (view, _completion, from, to) => {
      recordUsage(`table:${table}`);
      const after = ALIAS_AFTER.exec(view.state.sliceDoc(to, Math.min(view.state.doc.length, to + 80)));
      const hasAlias = !!after && !NOT_ALIAS_WORDS.has(after[1].toLowerCase());
      const insert = hasAlias ? text : `${text} ${alias}`;
      view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: "input.complete" });
    },
  };
}

const NOT_ALIAS_WORDS = new Set([
  "where", "join", "inner", "left", "right", "full", "outer", "cross", "natural", "on", "using",
  "group", "order", "having", "limit", "union", "except", "intersect", "window", "for", "lock",
]);

const CONDITION_BOOST: Record<JoinCondition["source"], number> = { fk: 30, key: 20, name: 10 };

// La tabla del JOIN que se esta escribiendo, las de antes y como se unen.
function currentJoin(env: SmartEnv, info: StatementInfo) {
  const target = info.before.length > 1 ? sideOf(env, info.before[info.before.length - 1]) : undefined;
  if (!target) return undefined;
  const earlier = info.before.slice(0, -1).map((relation) => sideOf(env, relation)).filter(isSide);
  return { target, earlier, conditions: joinConditions(env, earlier, target) };
}

// Si `condition` ya esta escrita en `text`, en un orden o en el otro.
function hasCondition(text: string, condition: string): boolean {
  const plain = (value: string) => value.replace(/\s+/g, "").toLowerCase();
  const [left, right] = condition.split(" = ");
  const words = ` ${text.replace(/\s*=\s*/g, "=")} `.toLowerCase().split(/[\s()]+/);
  return words.includes(plain(`${left}=${right}`)) || words.includes(plain(`${right}=${left}`));
}

// Despues de "ON " (o de "AND " dentro del ON): las condiciones por FK entre
// la tabla del JOIN y las anteriores; despues, las que se deducen de los
// nombres. Tras un AND, de a una columna y solo las que faltan. Empieza por la
// tabla que se esta escribiendo.
function onOptions(env: SmartEnv, info: StatementInfo, word: string): Completion[] {
  const tokens = sqlTokens(info.scope, env.lexical, info.wordFrom);
  const previous = tokens[tokens.length - 1];
  if (!previous || previous.kind !== "word" || (previous.text !== "on" && previous.text !== "and")) return [];
  const join = currentJoin(env, info);
  if (!join) return [];
  const { target, conditions } = join;
  const written = info.scope.slice(info.before[info.before.length - 1].from, info.wordFrom);
  const options = new Map<string, Completion>();
  for (const condition of conditions) {
    const parts = previous.text === "on" ? [condition] : condition.pairs.map((pair) => ({ ...condition, pairs: [pair] }));
    for (const part of parts) {
      const starts = (text: string) => text.toLowerCase().startsWith(word.toLowerCase());
      const turned = { ...part, originFirst: !part.originFirst };
      const turn = !starts(conditionText(env, part, target.ref)) && starts(conditionText(env, turned, target.ref));
      const pieces = conditionPieces(env, turn ? turned : part, target.ref);
      const label = pieceText(pieces);
      if (options.has(label) || (previous.text === "and" && hasCondition(written, label))) continue;
      options.set(label, joinOption(label, [pieces], "ON", CONDITION_BOOST[condition.source], target.name));
    }
  }
  return [...options.values()];
}

// Tras la tabla de un JOIN (`JOIN orders o|`): su alias, el ON o el USING ya
// resueltos, antes que el ON solo y que ORDER. Solo por clave; un nombre en comun es muy poco para ofrecerlo sin
// que se pida.
function joinTailOptions(env: SmartEnv, info: StatementInfo, word: string): Completion[] {
  const join = currentJoin(env, info);
  const relation = info.before[info.before.length - 1];
  if (!join || relation.using) return [];
  const typed = word.toLowerCase();
  const alias = relation.alias || !info.isQuery ? undefined : aliasFor(relation.table, info.taken, env.reserved);
  const options = new Map<string, Completion>();
  const push = (parts: Piece[][], boost: number) => {
    const label = parts.map(pieceText).join(" ");
    if (!options.has(label)) options.set(label, joinOption(parts[0][0].text, parts, "ON", boost, join.target.name));
  };
  for (const condition of join.conditions) {
    if (condition.source === "name") continue;
    const using = info.known ? usingPieces(env, join.earlier, condition) : undefined;
    const less = condition.source === "fk" ? 0 : 2;
    if ("on".startsWith(typed)) push([[ON, SPACE, ...conditionPieces(env, condition, join.target.ref)]], 26 - less);
    if (using && "using".startsWith(typed)) push([using], 22 - less);
    if (alias?.startsWith(typed)) push([[{ text: alias, role: "qualifier" }], [ON, SPACE, ...conditionPieces(env, condition, alias)]], 24 - less);
  }
  return [...options.values()];
}

// Dentro de `JOIN t USING (|`: las columnas que las dos partes tienen en comun
// y que no se escribieron todavia; primero las de una clave. undefined si el
// cursor no esta ahi.
function usingOptions(env: SmartEnv, info: StatementInfo): Completion[] | undefined {
  const tokens = sqlTokens(info.scope, env.lexical, info.wordFrom);
  let i = tokens.length - 1;
  while (i >= 0 && (tokens[i].kind === "word" || tokens[i].kind === "quoted" || tokens[i].kind === "comma")) i -= 1;
  if (!env.joinUsing || tokens[i]?.kind !== "lparen" || tokens[i - 1]?.text !== "using") return undefined;
  const written = info.before[info.before.length - 1]?.using;
  const join = written && currentJoin(env, info);
  if (!join) return undefined;
  const options = new Map<string, Completion>();
  for (const condition of join.conditions) {
    for (const pair of condition.pairs) {
      const name = pair.target;
      if (options.has(name) || !env.nameMatches(name, true, pair.origin) || !fitsUsing(env, join.earlier, name)) continue;
      if (written.some((column) => env.nameMatches(column, true, name))) continue;
      const column = join.target.columns.find(({ label }) => label === name) as Completion;
      options.set(name, { ...column, boost: CONDITION_BOOST[condition.source], apply: insertAs(env.identifier(name)) });
    }
  }
  return [...options.values()];
}

// Columnas sin calificar con varias tablas en la sentencia: las de todas;
// si un nombre existe en mas de una, calificado (`tac.abon_codi`) para que la
// consulta no quede ambigua. Por encima del resto de lo que se ofrece.
function relationColumnOptions(env: SmartEnv, relations: StatementRelation[]): Completion[] {
  const tables = relations
    .map((relation) => ({
      relation,
      columns: resolveTable(env.tableIndex, relation, env.nameMatches)?.columns ?? [],
    }))
    .filter((item) => item.columns.length > 0);
  // Dos columnas son la misma como las ve el motor: en Postgres "Id" e id
  // son distintas; en MySQL, la misma.
  const caseSensitive = !env.nameMatches("A", true, "a");
  const nameKey = (name: string) => (caseSensitive ? name : name.toLowerCase());
  // Unida con USING, la columna es una sola: no es ambigua.
  const merged = (relation: StatementRelation, name: string) => !!relation.using?.some((column) => nameKey(column) === nameKey(name));
  const count = new Map<string, number>();
  for (const { relation, columns } of tables) {
    for (const column of columns) if (!merged(relation, column.label)) count.set(nameKey(column.label), (count.get(nameKey(column.label)) ?? 0) + 1);
  }
  const options: SqlCompletion[] = [];
  const seen = new Set<string>();
  for (const [index, { relation, columns }] of tables.entries()) {
    for (const column of columns) {
      const ambiguous = (count.get(nameKey(column.label)) ?? 0) > 1;
      const label = ambiguous ? `${relationRef(relation)}.${column.label}` : column.label;
      if (seen.has(nameKey(label))) continue;
      seen.add(nameKey(label));
      options.push({
        ...column,
        label,
        boost: (column.boost ?? 0) + 2,
        sortText: `${String(index).padStart(3, "0")}.${column.sortText ?? ""}`,
        // Calificada: la referencia como se escribio y la columna como la lee
        // el motor.
        ...(ambiguous
          ? {
              row: { left: qualified(relationRef(relation), column.label, "column") },
              insert: `${relationRef(relation)}.${env.identifier(column.label)}`,
              apply: insertAs(`${relationRef(relation)}.${env.identifier(column.label)}`),
            }
          : {}),
      });
    }
  }
  return options;
}

export function insertAs(text: string): Exclude<NonNullable<Completion["apply"]>, string> {
  return (view, _completion, from, to) => {
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.complete" });
  };
}

// Las tablas de los schemas que no son el por defecto, calificadas
// (`ventas.orders`), para el FROM y los JOIN: por debajo de las del schema
// de la conexion.
function otherSchemaTables(env: SmartEnv, info: StatementInfo, aliased: boolean): Completion[] {
  const options: Completion[] = [];
  for (const entry of env.tableIndex.byKey.values()) {
    if (entry.schema === env.defaultSchema) continue;
    const text = writtenName(env, entry.name, entry.schema);
    const option: SqlCompletion = {
      label: `${entry.schema}.${entry.name}`,
      row: { left: qualified(entry.schema, entry.name, "table") },
      type: entry.kind,
      boost: boostFor(`table:${entry.name}`) - 2,
      apply: insertAs(text),
    };
    options.push(aliased ? withAlias(option, env, info, entry.name, text) : option);
  }
  return options;
}

// "… ON a.id = b.id jo|": la condicion ya termino (lo anterior es un
// operando: un nombre, un numero, una comilla o un parentesis que cierra, y
// no una palabra que pide otra expresion), asi que "jo" empieza el
// siguiente JOIN.
function afterCompleteCondition(text: string, wordFrom: number): boolean {
  const before = text.slice(Math.max(0, wordFrom - 200), wordFrom);
  if (!/[\w`"')\]]\s+$/.test(before)) return false;
  return !/\b(on|and|or|not|in|is|like|between|when|then|else)\s+$/i.test(before);
}

// Relaciones/columnas del catalogo propio llevan un type por clase de
// objeto; "type" (nombre de schema
// intermedio) y "constant" (alias conocido) los agrega la propia libreria en
// completeFromSchema.
// Filtrar por esto es lo que hace que "SELECT * fro|"/"se|" dejen de
// ofrecer tablas sueltas sin tocar la resolucion de alias.columna (que pasa
// por la rama "qualified" de buildCompletionSource, sin filtrar).
function filterSchemaResult(result: CompletionResult | null, policy: CompletionPolicy): CompletionResult | null {
  if (!result) return null;
  if (policy.schemaMode === "fallback") return result;
  if (policy.schemaMode === "none") return null;

  const options = result.options.filter((option) => {
    if (option.type === "table" || option.type === "view" || option.type === "materializedView" || option.type === "schema" || option.type === "type") return policy.schemaMode === "relations";
    // "constant" (alias) y todo lo demas (columnas) son utiles para armar
    // una expresion ("alias.columna"), no para nombrar una relacion.
    return policy.schemaMode === "expressions";
  });

  if (options.length === 0) return null;
  return { ...result, options };
}

function rankKeywordResult(result: CompletionResult | null, policy: CompletionPolicy): CompletionResult | null {
  if (!result) return null;

  let options = result.options;
  if (policy.allowedKeywords) {
    const allowed = policy.allowedKeywords;
    options = options.filter((option) => allowed.has(option.label.toLowerCase()));
  }
  options = options.map((option) => {
    const extra = policy.keywordBoost(option.label);
    return extra === 0 ? option : { ...option, boost: (option.boost ?? 0) + extra };
  });

  if (options.length === 0) return null;
  return { ...result, options };
}

// Descripcion corta de las keywords mas usadas (texto gris del tooltip de
// autocompletado). Se traduce al armar cada fuente de completado, que
// SqlEditor.svelte vuelve a crear al cambiar el idioma.
const KEYWORD_DETAILS: Record<string, MessageKey> = {
  SELECT: "editor.completion.SELECT",
  INSERT: "editor.completion.INSERT",
  UPDATE: "editor.completion.UPDATE",
  DELETE: "editor.completion.DELETE",
  CREATE: "editor.completion.CREATE",
  ALTER: "editor.completion.ALTER",
  DROP: "editor.completion.DROP",
  FROM: "editor.completion.FROM",
  WHERE: "editor.completion.WHERE",
  JOIN: "editor.completion.JOIN",
  ON: "editor.completion.ON",
  GROUP: "editor.completion.GROUP",
  ORDER: "editor.completion.ORDER",
  HAVING: "editor.completion.HAVING",
  LIMIT: "editor.completion.LIMIT",
  CASE: "editor.completion.CASE",
  WHEN: "editor.completion.WHEN",
  WITH: "editor.completion.WITH",
  UNION: "editor.completion.UNION",
  VALUES: "editor.completion.VALUES",
};

function buildKeywordCompletion(label: string, type: string): Completion {
  const detailKey = KEYWORD_DETAILS[label] ?? (type === "type" ? "editor.completion.sqlType" : undefined);
  return {
    label,
    // NULL, TRUE y similares: lang-sql los llama "variable".
    type: type === "type" ? type : "keyword",
    detail: detailKey ? translate(detailKey) : undefined,
    boost: -1,
  };
}

function mergeCompatibleResults(
  schemaResult: CompletionResult | null,
  keywordResult: CompletionResult | null,
): CompletionResult | null {
  if (!schemaResult && !keywordResult) return null;
  if (!keywordResult) return schemaResult;
  if (!schemaResult) return keywordResult;

  if (schemaResult.from === keywordResult.from && schemaResult.to === keywordResult.to) {
    // Sin validFor a proposito: CodeMirror vuelve a pedir en cada edicion
    // relevante en vez de reusar un resultado ya filtrado para un contexto
    // que pudo haber cambiado (ver plan, fase 4 para un validFor consciente
    // del contexto una vez que esto se mida en uso real).
    return { from: schemaResult.from, to: schemaResult.to, options: [...schemaResult.options, ...keywordResult.options], getMatch: sameMatch };
  }

  // Rangos distintos (p.ej. una completion calificada que consume una
  // comilla de cierre extra): no se puede combinar sin romper el reemplazo
  // de texto de alguno de los dos, asi que se prioriza el de catalogo.
  return schemaResult.options.length > 0 ? schemaResult : keywordResult;
}

// Elegir una opcion cambia la palabra entera, tambien lo que queda tras el
// cursor (`nom|xx`).
function replaceWord(option: Completion, rest: number): Completion {
  const write = typeof option.apply === "function" ? option.apply : insertAs(option.apply ?? option.label);
  return { ...option, apply: (view, completion, from, to) => write(view, completion, from, to + rest) };
}

function refineResult(result: CompletionResult | null, refine: RefineContext, rest: number): CompletionResult | null {
  const options = result && refineOptions(result.options, refine);
  if (!options) return null;
  // Sin validFor: cada tecla vuelve a preguntar que cabe.
  return { from: result.from, to: result.to, getMatch: result.getMatch, options: rest > 0 && result.to === undefined ? options.map((option) => replaceWord(option, rest)) : options };
}

// Une schemaCompletionSource (tablas/columnas, con alias.columna resuelto),
// keywordCompletionSource (keywords propias del dialecto activo) y el
// completado de JOIN de arriba bajo una sola fuente, filtrando y boosteando
// segun la clausula SQL detectada (editor/context.ts + editor/completionPolicy.ts).
// Es la unica desviacion de "que lo resuelva la libreria sola" de este
// archivo, y es necesaria: autocompletion({override}) es todo o nada, asi
// que una tercera fuente propia no se puede sumar al merge automatico que
// hace sql() por si sola sin que nosotros nos hagamos cargo del filtrado.
export function buildCompletionSource(options: {
  dialect: SQLDialect;
  // El SQL del motor de la conexion (lib/engines), o el estandar sin ella.
  engine: SqlProfile;
  schema: CatalogSchema;
  defaultSchema?: string;
  fkIndex: FkIndex;
  tableIndex?: TableIndex;
  catalogCompletions?: ReturnType<typeof buildCatalogCompletions>;
}): CompletionSource {
  const { dialect, engine, schema, defaultSchema, fkIndex } = options;
  const schemaNames = new Set(Object.keys(schema));
  // Las keywords se muestran e insertan en mayusculas. Identificadores del
  // catalogo conservan exactamente el nombre que entrega la base de datos.
  const keywordSource = keywordCompletionSource(dialect, true, buildKeywordCompletion);
  const catalog = options.catalogCompletions ?? buildCatalogCompletions([], engine, defaultSchema);
  const tablePrefixStart = prefixStartForNames([...(options.tableIndex?.byKey.values() ?? [])].map((entry) => entry.name));
  const baseEnv: SmartEnv = {
    lexical: engine.lexical,
    nameMatches: engine.nameMatches,
    identifier: engine.identifier,
    // Por el nombre exacto del catalogo (a una tabla se llega resolviendo lo
    // escrito con resolveTable).
    fkIndex,
    tableIndex: options.tableIndex ?? EMPTY_TABLE_INDEX,
    defaultSchema,
    reserved: new Set([...reservedWords(dialect), ...engine.reservedWords]),
    joinUsing: engine.joinUsing,
  };

  // La del FROM que corresponde al cursor, no la de un CTE o una subconsulta.
  const defaultTable = (text: string, offset: number) =>
    (text.length <= MAX_SMART_STATEMENT ? extractDefaultTable(visibleScope(text, offset, engine.lexical, true), offset) : undefined) ??
    extractDefaultTable(text, offset);

  const complete = async (context: CompletionContext): Promise<CompletionResult | null> => {
    // Solo la sentencia actual: con documentos enormes, nunca el texto
    // entero (ni el limite de classifyContext contado desde el inicio).
    const current = statementTextAt(context.state, context.pos);
    const schemaSource = (at: CompletionContext) =>
      completeFromCatalog(at, { dialect, schema, defaultSchema, defaultTable: defaultTable(current.text, current.offset) });
    const word = context.matchBefore(/\w*/);
    const catalogStart = catalog.prefixStart(current.text, current.offset);
    const baseWordFrom = current.offset - (context.pos - (word?.from ?? context.pos));
    const wordFrom = Math.min(baseWordFrom, catalogStart, tablePrefixStart(current.text, current.offset));
    // Un nombre de varias palabras (`My Func`) se clasifica desde su principio.
    const clauseContext = classifyContext(current.text, wordFrom < baseWordFrom ? wordFrom : current.offset, engine.lexical);
    const policy = completionPolicy(clauseContext, engine);
    const absoluteWordFrom = context.pos - (current.offset - wordFrom);
    const typing = !!word && (absoluteWordFrom < context.pos || context.explicit);
    // El parentesis de un USING no es una clausula: el clasificador no lo ubica.
    const inUsing = clauseContext.lexical === "code" && /\busing\s*\([^()]*$/i.test(current.text.slice(Math.max(0, current.offset - 2000), current.offset));
    const smart = current.text.length <= MAX_SMART_STATEMENT && (clauseContext.confidence !== "unknown" || inUsing);
    const start = wordFrom;
    const small = current.text.length <= MAX_SMART_STATEMENT;
    const ctes = small ? cteTables(baseEnv, current.text, current.offset) : undefined;
    const env: SmartEnv = ctes ? { ...baseEnv, tableIndex: { ...baseEnv.tableIndex, ctes } } : baseEnv;
    if (small) {
      const whole =
        valueOptions(env, current, clauseContext.lexical, context) ??
        (clauseContext.lexical === "code" ? (starOption(env, current, context) ?? insertOptions(env, current, context.pos)) : undefined);
      if (whole !== undefined) return whole;
    }
    const info = smart && word ? statementInfo(env, current.text, { from: start, to: current.offset }) : null;
    const target = current.text.length <= MAX_SMART_STATEMENT
      ? catalogPosition(current.text, start, engine, clauseContext.position)
      : { position: "unknown" as const };
    const relationQualifier = !!target.schema && !!info?.relations.some((relation) =>
      engine.nameMatches(target.schema!, target.schemaQuoted ?? false, relation.alias ?? relation.table),
    );
    const schemaQualified = !!target.schema && !relationQualifier && catalog.hasSchema(target.schema, target.schemaQuoted);
    // Tras "schema." en CALL o DDL de rutinas, la lista sale con solo el punto.
    const routineAfterDot = schemaQualified && ["call", "procedure", "function", "routine"].includes(target.position);
    const catalogResult = word && (typing || routineAfterDot) && current.text.length <= MAX_SMART_STATEMENT && clauseContext.lexical === "code" && clauseContext.position !== "statement-start" && clauseContext.position !== "alias" && clauseContext.position !== "select-tail" && clauseContext.position !== "relation-tail" && clauseContext.position !== "keyword-continuation"
      ? catalog.complete(target.position, absoluteWordFrom, schemaQualified ? target.schema : undefined, target.schemaQuoted)
      : null;

    const typed = current.text.slice(start, current.offset);
    // Lo que sigue de la palabra bajo el cursor. Sin nada escrito, solo tras un
    // punto: `SELECT |FROM` no es cambiar el FROM.
    const rest = typed || clauseContext.qualified ? /^\w*/.exec(current.text.slice(current.offset, current.offset + 200))![0].length : 0;
    // La keyword JOIN sola, por encima de los JOIN completos.
    let joinFirst = false;
    // La tabla que no se relaciona con ninguna.
    let lonely: string | undefined;
    const refined = (result: CompletionResult | null) =>
      refineResult(result, { typed, position: clauseContext.position, place: target.position, explicit: context.explicit, joining: joinFirst, alone: !!info && info.relations.length === 0 }, rest);

    if (info) {
      const columns = inUsing ? usingOptions(env, info) : undefined;
      if (columns) return columns.length > 0 ? { from: absoluteWordFrom, options: columns } : null;
      // Recien escrito "JOIN " u "ON ", sin una letra todavia: solo lo que dice
      // una clave foranea, que es casi siempre lo que sigue.
      if (!typing && /\s$/.test(current.text.slice(0, start))) {
        const { position, clause } = clauseContext;
        const ready =
          position === "relation-target" && clause === "join"
            ? joinOptions(env, info, false)
            : position === "expression" && clause === "on"
              ? onOptions(env, info, "").filter((option) => option.boost === CONDITION_BOOST.fk && /\bon\s+$/i.test(current.text.slice(0, start)))
              : clause === "group-by" && /\bby\s+$/i.test(current.text.slice(0, start))
                ? groupByOptions(env, info, "")
                : [];
        return ready.length > 0 ? { from: context.pos, options: ready, getMatch: sameMatch } : null;
      }
    }

    // "alias.columna"/"schema.tabla" ya escritos: la libreria resuelve esto
    // mejor de lo que nosotros podriamos, no hay que filtrarlo.
    if (clauseContext.qualified && !schemaQualified) {
      const named = target.schema && ctes && info?.relations.find((relation) => engine.nameMatches(target.schema!, !!target.schemaQuoted, relation.alias ?? relation.table));
      const cte = named && resolveTable(env.tableIndex, named, env.nameMatches);
      if (cte && ctes.has(cte.name.toLowerCase())) return refined({ from: absoluteWordFrom, options: cte.columns });
      const result = schemaSource(context);
      return refined(result && { ...result, from: Math.min(result.from, absoluteWordFrom) });
    }

    const [rawSchema, keywordResultRaw] = await Promise.all([schemaSource(context), keywordSource(context)]);
    const schemaResultRaw = rawSchema && {
      ...rawSchema,
      options: rawSchema.options.map((option) => option.type === "type" && schemaNames.has(option.label) ? { ...option, type: "schema" } : option),
    };
    const schemaMode = target.position === "relation" ? "relations" : target.position === "expression" || target.position === "function" ? "expressions" : target.position === "unknown" ? policy.schemaMode : "none";
    let schemaResult = filterSchemaResult(schemaResultRaw, { ...policy, schemaMode });
    if (schemaResult && target.position === "relation" && absoluteWordFrom < schemaResult.from) {
      schemaResult = { ...schemaResult, from: absoluteWordFrom };
    }
    if (schemaQualified && target.position === "unknown") schemaResult = filterSchemaResult(schemaResultRaw, { ...policy, schemaMode: "relations" });
    if (schemaQualified && target.position === "relation") schemaResult = filterSchemaResult(schemaResultRaw, { ...policy, schemaMode: "relations" });
    // La libreria toma por alias la palabra que se escribe (`... o.id jo|`).
    if (info && schemaResult) {
      const result: CompletionResult = schemaResult;
      schemaResult = { ...result, options: result.options.filter((option) => option.type !== "constant" || info.taken.has(option.label.replace(/^\W|\W$/g, "").toLowerCase())) };
    }
    const extra: Completion[] = [];

    if (info && word && typing) {
      const { position, clause } = clauseContext;
      const writingJoin =
        word.from < word.to &&
        "join".startsWith(current.text.slice(start, current.offset).toLowerCase()) &&
        (position === "relation-tail" ||
          (position === "keyword-continuation" && clauseContext.pendingKeyword === "join") ||
          (position === "expression" && clause === "on" && afterCompleteCondition(current.text, start)));
      if (writingJoin && info.before.length > 0) {
        extra.push(...joinOptions(env, info, true));
        joinFirst = true;
        lonely = extra.length === 0 ? unrelated(env, info) : undefined;
      }
      if (position === "relation-tail" && clause === "join") {
        extra.push(...joinTailOptions(env, info, current.text.slice(start, current.offset)));
      }

      if (position === "relation-target") {
        const aliased = clause === "join" && info.isQuery;
        if (clause === "join") extra.push(...joinOptions(env, info, false));
        for (const cte of ctes?.values() ?? []) {
          extra.push({ label: cte.name, type: "table", detail: "WITH", boost: 30, apply: insertAs(env.identifier(cte.name)) });
        }
        // Las de otros schemas, calificadas.
        extra.push(...otherSchemaTables(env, info, aliased));
        // La tabla elegida en un JOIN, con su alias.
        if (schemaResult && aliased) {
          const result: CompletionResult = schemaResult;
          schemaResult = {
            ...result,
            options: result.options.map((option) => (["table", "view", "materializedView"].includes(option.type ?? "") ? withAlias(option, env, info) : option)),
          };
        }
      }

      if (position === "expression") {
        if (clause === "on") {
          const conditions = onOptions(env, info, typed);
          extra.push(...conditions);
          // El alias ya escrito entero no aporta nada y taparia la condicion.
          if (conditions.length > 0 && schemaResult) {
            const result: CompletionResult = schemaResult;
            schemaResult = { ...result, options: result.options.filter((option) => option.type !== "constant" || option.label !== typed) };
          }
        }
        // Varias tablas: sus columnas (calificadas si son ambiguas) en vez de
        // solo las de la primera.
        if (info.relations.length > 1 || ctes || /^\s*update\b/i.test(current.text)) {
          if (schemaResult) {
            const result: CompletionResult = schemaResult;
            schemaResult = { ...result, options: result.options.filter((option) => !isColumn(option)) };
          }
          extra.push(...relationColumnOptions(env, info.relations));
        }
        if (clause === "select" && typed && info.relations.length === 0) extra.push(...columnsWithFrom(env, current, info, typed));
        if (clause === "group-by") extra.push(...groupByOptions(env, info, typed));
        if (clause === "order-by") extra.push(...orderByOptions(env, info));
      }
    }

    const extraResult: CompletionResult | null = extra.length > 0 && word ? { from: word.from, options: extra, getMatch: sameMatch } : null;
    const withExtra = mergeCompatibleResults(mergeCompatibleResults(schemaResult, catalogResult), extraResult);
    let keywordResult = schemaQualified ? null : rankKeywordResult(keywordResultRaw, policy);
    // Tras CALL solo hay procedures; tras DROP|ALTER PROCEDURE|FUNCTION, ademas
    // IF y EXISTS.
    if (keywordResult && (target.position === "call" || target.position === "procedure" || target.position === "function" || target.position === "routine")) {
      const keep = target.position === "call" ? /^$/ : /^(?:IF|EXISTS)$/i;
      const options = keywordResult.options.filter((option) => keep.test(option.label));
      keywordResult = options.length > 0 ? { ...keywordResult, options } : null;
    }
    if (keywordResult && catalogResult) {
      const functions = new Set(catalogResult.options.filter((option) => option.type === "function").map((option) => option.label.toLowerCase()));
      keywordResult = { ...keywordResult, options: keywordResult.options.filter((option) => !functions.has(option.label.toLowerCase())) };
      if (keywordResult.options.length === 0) keywordResult = null;
    }
    if (joinFirst && keywordResult) {
      const result: CompletionResult = keywordResult;
      keywordResult = {
        ...result,
        options: result.options.map((option) =>
          option.label === "JOIN" ? { ...option, boost: Math.max(option.boost ?? 0, 40), ...(lonely ? { detail: translate("editor.completion.noForeignKeys", { table: lonely }) } : {}) } : option,
        ),
      };
    }
    return refined(mergeCompatibleResults(withExtra, keywordResult));
  };
  return async (context) => {
    const result = await complete(context);
    const current = statementTextAt(context.state, context.pos);
    if (current.text.length > MAX_SMART_STATEMENT) return result;
    return fixedTable({ env: baseEnv, dialect, current, context, result, complete });
  };
}
