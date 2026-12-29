// Los textos mas anchos de cada columna, para darle su ancho inicial. Recorre
// todos los caracteres de la pagina (con cientos de columnas, millones), asi que
// va por codigo de caracter y tabla plana: el mismo resultado que sumar
// measureText de cada uno, sin una busqueda ni una expresion regular por celda.

export interface Candidate {
  estimate: number;
  text: string;
}

// Los anchos ya calculados de cada pagina de filas (que no cambia una vez
// recibida): volver a la pestaña de un resultado no lo mide de nuevo.
export const bodyWidths = new WeakMap<readonly unknown[], { font: string; widths: number[] }>();

const CANDIDATES = 3;
const SPACE = 32;

// white-space:nowrap colapsa saltos de linea/tabs/espacios repetidos en un solo
// espacio al dibujar; medirlos sin colapsar sobreestima el ancho.
export function displayedText(value: string): string {
  return /\s\s|[\t\n\r]/.test(value) ? value.replace(/\s+/g, " ") : value;
}

export function widestTexts(
  rows: readonly (readonly (string | null | undefined)[])[],
  columnCount: number,
  measure: (character: string) => number,
): { widest: Candidate[][]; hasNull: boolean[] } {
  // NaN: todavia sin medir.
  const latin = new Float64Array(256).fill(NaN);
  const others = new Map<string, number>();
  const widthOf = (character: string): number => {
    let width = others.get(character);
    if (width === undefined) others.set(character, (width = measure(character)));
    return width;
  };
  const latinWidth = (code: number) => (latin[code] = measure(String.fromCharCode(code)));

  const estimateSlowly = (text: string) => {
    let estimate = 0;
    for (const character of text) estimate += widthOf(character);
    return estimate;
  };

  // El ancho de un texto que se dibuja tal cual; -1 si hay que mirarlo despacio
  // (espacios que colapsan, o caracteres fuera de Latin-1).
  const estimateOf = (text: string): number => {
    let estimate = 0;
    let afterSpace = false;
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code > 255) return -1;
      if (code <= SPACE || code === 160) {
        if (code !== SPACE || afterSpace) return -1;
        afterSpace = true;
      } else afterSpace = false;
      const width = latin[code];
      estimate += width === width ? width : latinWidth(code);
    }
    return estimate;
  };

  const widest = Array.from({ length: columnCount }, () => [] as Candidate[]);
  const hasNull = new Array<boolean>(columnCount).fill(false);
  for (const row of rows) {
    for (let index = 0; index < columnCount; index++) {
      const value = row[index];
      if (value === null || value === undefined) {
        hasNull[index] = true;
        continue;
      }
      if (value === "") continue;
      let text = value;
      let estimate = estimateOf(value);
      if (estimate < 0) {
        text = displayedText(value);
        estimate = estimateSlowly(text);
      }
      const candidates = widest[index];
      if (candidates.length < CANDIDATES) {
        candidates.push({ estimate, text });
        continue;
      }
      let smallest = 0;
      for (let i = 1; i < candidates.length; i++) if (candidates[i].estimate < candidates[smallest].estimate) smallest = i;
      if (estimate > candidates[smallest].estimate) candidates[smallest] = { estimate, text };
    }
  }
  return { widest, hasNull };
}
