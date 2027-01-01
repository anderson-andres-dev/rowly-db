// Lo que queda de la lista: solo lo que empieza por lo escrito y cabe donde
// esta el cursor (docs/specs/editor/mockup/autocompletado). Sin estado ni DOM.

import type { Completion } from "@codemirror/autocomplete";
import type { CatalogPosition } from "$lib/editor/catalogCompletions";
import type { PositionKind } from "$lib/editor/context";

// Las palabras que caben en una expresion o la terminan. Las de cada motor las
// pone su dialecto: las que no conoce no estan en la lista.
const EXPRESSION_WORDS = new Set(
  ("all and any array as asc at between binary both by case cast collate cross cube current current_date current_time current_timestamp " +
    "current_user date default desc distinct div else end escape except exists false fetch filter first following for from full group grouping having ilike in inner intersect " +
    "interval into is isnull join last lateral leading left like limit localtime localtimestamp mod natural next not notnull null nulls offset on only or " +
    "order outer over overlaps partition preceding range regexp right rlike rollup row rows select separator sets similar some symmetric then time timestamp trailing " +
    "true unbounded union unknown using values when where window with within without xor zone").split(" "),
);
// Las de todos los dias: las demas (COLLATE, NATURAL) solo salen si no hay otra
// cosa que empiece igual.
const COMMON_WORDS = new Set(
  ("and as asc between case cast desc distinct else end exists false from group having ilike in interval is join like limit not null offset on or order " +
    "then true union when where").split(" "),
);
// Lo que va despues del FROM: sin el, no cabe.
const AFTER_FROM = new Set(["where", "group", "order", "having", "limit"]);
// Lo que puede ir entre TABLE, VIEW... y el nombre del objeto.
const BEFORE_NAME = new Set(["if", "not", "exists", "only"]);
const OBJECTS = new Set(["table", "view", "materializedView", "schema", "constant", "join"]);

export const COLUMN_TYPES: ReadonlySet<string> = new Set(["column", "column-pk", "column-fk"]);
export const isColumn = (option: Completion) => COLUMN_TYPES.has(option.type ?? "");

export interface RefineContext {
  // Lo escrito antes del cursor, sin comillas.
  typed: string;
  position: PositionKind;
  place: CatalogPosition;
  // Se pidio con Ctrl+Espacio.
  explicit: boolean;
  // Tras una condicion entera, lo escrito empieza el siguiente JOIN.
  joining?: boolean;
  // Todavia no hay ninguna tabla en la consulta.
  alone?: boolean;
}

const isWord = (option: Completion) => option.type === "keyword" || option.type === "type";

// Las iniciales de un nombre: `ventas_detalle` es `vd`.
const initials = (name: string) => name.split(/[_\s.-]+|(?<=[a-z0-9])(?=[A-Z])/).map((part) => part[0] ?? "").join("").toLowerCase();

function fits(option: Completion, context: RefineContext, typed: string): boolean {
  const label = option.label.toLowerCase();
  if (isWord(option)) {
    if (!label.startsWith(typed) || (context.alone && context.position === "expression" && AFTER_FROM.has(label))) return false;
    if (context.place === "relation") return BEFORE_NAME.has(label);
    return context.position !== "expression" || EXPRESSION_WORDS.has(label) || (!!context.joining && label === "join");
  }
  if (context.place === "relation" && context.position !== "relation-tail" && !OBJECTS.has(option.type ?? "")) return false;
  if (option.type === "join") return true;
  if (option.type === "function") return label.startsWith(typed);
  // Un nombre, por el principio de cualquiera de sus partes o por sus iniciales;
  // en medio de una palabra, solo con tres letras o mas (`to` esta en
  // `customer`).
  if (label.startsWith(typed) || /[_\s.-]/.test(label[label.indexOf(typed, 1) - 1] ?? "")) return true;
  return (typed.length > 2 && label.includes(typed)) || initials(option.label).startsWith(typed);
}

// null: no hay nada que completar, y Enter baja de linea.
export function refineOptions<T extends Completion>(options: readonly T[], context: RefineContext): T[] | null {
  const typed = context.typed.toLowerCase();
  const fitting = typed ? options.filter((option) => fits(option, context, typed)) : [...options];
  const common = context.position === "expression" ? fitting.filter((option) => !isWord(option) || COMMON_WORDS.has(option.label.toLowerCase())) : fitting;
  const left = common.length > 0 ? common : fitting;
  if (left.length === 0) return null;
  // Lo escrito ya es una opcion entera. Con JOIN y ON todavia falta elegir.
  const whole = typed && !context.explicit ? left.filter((option) => option.label.toLowerCase() === typed) : [];
  if (whole.length === 0 || left.some((option) => option.type === "join")) return left;
  // Una palabra de SQL entera no tapa lo de la base que empieza igual.
  const objects = whole.every(isWord) ? left.filter((option) => !isWord(option)) : [];
  return objects.length > 0 ? objects : null;
}
