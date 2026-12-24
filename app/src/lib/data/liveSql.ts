// El SQL con que se resaltan o editan filas de una grilla y como se vuelve de
// lo que contesta la base a las filas que se ven. Sin estado.
import type { SqlProfile } from "$lib/engines";
import { sqlLiteral } from "$lib/results/filterBuilder";
import type { CellValue, EditableColumn, ResultEditInfo } from "$lib/results/resultEditing";
import type { QueryColumn, QueryRow } from "$lib/types";

// Las columnas que identifican una fila: su clave si el resultado se puede
// editar; si no, la fila entera (dos iguales cumplen lo mismo).
export function identity(columns: readonly QueryColumn[], info: ResultEditInfo | null): number[] {
  const keys = info?.keyColumns.map((key) => info.columns.findIndex((column) => column?.name.toLowerCase() === key.toLowerCase())) ?? [];
  return keys.length > 0 && !keys.includes(-1) ? keys : columns.map((_, index) => index);
}

// La consulta de la grilla como subconsulta: la condicion habla de sus
// columnas, sean de la tabla que sean. Los saltos de linea cierran un
// comentario al final de cualquiera de las partes.
export function matchingSql(
  base: string,
  columns: readonly QueryColumn[],
  picked: readonly number[],
  where: string,
  expressions: readonly string[],
  engine: SqlProfile,
): string {
  const values = [
    ...picked.map((index) => engine.identifier(columns[index].name)),
    ...expressions.map((expression, index) => `(\n${expression}\n) AS rowly_new_${index + 1}`),
  ];
  return `SELECT ${values.join(", ")}\nFROM (\n${base}\n) AS rowly_rows\nWHERE (\n${where}\n)`;
}

// Las filas elegidas a mano, dichas por su clave.
export function keysWhere(
  rows: readonly QueryRow[],
  chosen: readonly number[],
  columns: readonly QueryColumn[],
  picked: readonly number[],
  engine: SqlProfile,
): string {
  return chosen
    .map((row) => {
      const parts = picked.map((index) => {
        const value = rows[row][index];
        const name = engine.identifier(columns[index].name);
        return value === null ? `${name} IS NULL` : `${name} = ${sqlLiteral(value, columns[index].type, engine)}`;
      });
      return `(${parts.join(" AND ")})`;
    })
    .join(" OR ");
}

const keyOf = (values: readonly (string | null)[]) => JSON.stringify(values);

// Las filas de la pagina que estan entre las que contesto la base, cada una
// con lo que la base calculo para ella.
export function locate(rows: readonly QueryRow[], picked: readonly number[], matches: readonly QueryRow[]): Map<number, QueryRow> {
  const found = new Map(matches.map((match) => [keyOf(match.slice(0, picked.length)), match.slice(picked.length)]));
  const located = new Map<number, QueryRow>();
  if (found.size === 0) return located;
  rows.forEach((row, index) => {
    const values = found.get(keyOf(picked.map((column) => row[column])));
    if (values) located.set(index, values);
  });
  return located;
}

// Lo calculado, con los decimales que guarda su columna: la grilla enseña lo
// que va a quedar, no `10.98900`.
export function storedValue(raw: string | null, column: EditableColumn): CellValue {
  if (raw === null) return { kind: "null" };
  const scale = /^(?:numeric|decimal)\(\d+,\s*(\d+)\)/i.exec(column.dataType)?.[1];
  return { kind: "text", value: scale === undefined ? raw : roundDecimal(raw, Number(scale)) };
}

// Sobre el texto, sin pasar por coma flotante; el medio se aleja del cero,
// como en los servidores.
export function roundDecimal(text: string, scale: number): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return text;
  const [, sign, whole, fraction = ""] = match;
  const digits = BigInt(whole + fraction.slice(0, scale).padEnd(scale, "0")) + (fraction[scale] >= "5" ? 1n : 0n);
  const padded = digits.toString().padStart(scale + 1, "0");
  const value = scale === 0 ? padded : `${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
  return digits === 0n ? value : sign + value;
}
