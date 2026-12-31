// De que familia es una columna, por el nombre de su tipo: decide el icono del
// encabezado y la alineacion.
import { isNumericType } from "./gridSelectionSummary";

export type ColumnKind = "number" | "date" | "text" | "other";

const DATE = /^(date|datetime|time|timetz|timestamp|timestamptz|year|interval)\b/;
const TEXT = /^(char|character|varchar|bpchar|text|tinytext|mediumtext|longtext|enum|set|name|citext|uuid)\b/;

export function columnKind(type: string): ColumnKind {
  const name = type.trim().toLowerCase();
  if (isNumericType(name)) return "number";
  if (DATE.test(name)) return "date";
  if (TEXT.test(name)) return "text";
  return "other";
}
