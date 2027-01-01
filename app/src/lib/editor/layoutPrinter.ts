// Impresor con anchos reales: el formato se arma como un arbol de grupos y
// cada grupo va en una linea si cabe en lo que queda, o se abre. Es lo que
// permite respetar cualquier ancho, tambien los de una pantalla angosta.

export type Doc =
  | string
  | { type: "concat"; parts: Doc[] }
  // En una linea si cabe; si no, todos sus saltos se abren.
  | { type: "group"; content: Doc }
  | { type: "indent"; content: Doc }
  // Un espacio (o nada) si el grupo cabe; un salto de linea si no.
  | { type: "line"; flat: string }
  // Un salto de linea solo si lo que sigue no cabe.
  | { type: "fill" }
  | { type: "hard" }
  // Un comentario que termina su linea: lo que siga va en la de abajo.
  | { type: "comment"; text: string }
  // Relleno para alinear, si con el la linea sigue cabiendo.
  | { type: "pad"; size: number; rest: number };

export const concat = (...parts: Doc[]): Doc => ({ type: "concat", parts });
export const group = (...parts: Doc[]): Doc => ({ type: "group", content: concat(...parts) });
export const indent = (...parts: Doc[]): Doc => ({ type: "indent", content: concat(...parts) });
export const line: Doc = { type: "line", flat: " " };
export const softline: Doc = { type: "line", flat: "" };
export const fill: Doc = { type: "fill" };
export const hard: Doc = { type: "hard" };

export function join(items: Doc[], separator: Doc): Doc {
  return concat(...items.flatMap((item, index) => (index > 0 ? [separator, item] : [item])));
}

const forcedCache = new WeakMap<object, boolean>();

// Si trae un salto obligado, no puede ir en una linea.
export function isForced(doc: Doc): boolean {
  if (typeof doc === "string") return doc.includes("\n");
  const known = forcedCache.get(doc);
  if (known !== undefined) return known;
  let forced = false;
  if (doc.type === "hard" || doc.type === "comment") forced = true;
  else if (doc.type === "concat") forced = doc.parts.some(isForced);
  else if (doc.type === "group" || doc.type === "indent") forced = isForced(doc.content);
  forcedCache.set(doc, forced);
  return forced;
}

export function flatWidth(doc: Doc): number {
  if (typeof doc === "string") return doc.length;
  if (doc.type === "concat") return doc.parts.reduce((sum, part) => sum + flatWidth(part), 0);
  if (doc.type === "group" || doc.type === "indent") return flatWidth(doc.content);
  if (doc.type === "line") return doc.flat.length;
  return doc.type === "fill" ? 1 : 0;
}

interface Command {
  level: number;
  flat: boolean;
  doc: Doc;
}

export function print(doc: Doc, width: number, unit: string, unitWidth: number): string {
  const done: string[] = [];
  let row = "";
  let column = 0;
  let afterComment = false;
  const stack: Command[] = [{ level: 0, flat: false, doc }];

  const newline = (level: number) => {
    done.push(row.trimEnd());
    row = unit.repeat(level);
    column = level * unitWidth;
    afterComment = false;
  };

  // Si `first` y lo que le sigue hasta el proximo salto posible entran.
  const fits = (first: Command, pending: boolean): boolean => {
    let room = width - column;
    const queue: Command[] = [first];
    let rest = stack.length;
    while (room >= 0) {
      const command = queue.pop() ?? (rest > 0 ? stack[--rest] : undefined);
      if (!command) return true;
      const { doc: current, flat, level } = command;
      if (typeof current === "string") {
        const end = current.indexOf("\n");
        room -= end === -1 ? current.length : end;
        if (end !== -1) return room >= 0;
      } else if (current.type === "concat") {
        for (let index = current.parts.length - 1; index >= 0; index--) queue.push({ level, flat, doc: current.parts[index] });
      } else if (current.type === "indent") queue.push({ level, flat, doc: current.content });
      else if (current.type === "group") queue.push({ level, flat: (flat || pending) && !isForced(current), doc: current.content });
      else if (current.type === "line") {
        if (!flat) return true;
        room -= current.flat.length;
      } else if (current.type === "fill") {
        if (!flat) return true;
        room -= 1;
      } else if (current.type === "hard") return true;
      else if (current.type === "comment") return true;
    }
    return false;
  };

  while (stack.length > 0) {
    const { level, flat, doc: current } = stack.pop()!;
    if (typeof current === "string") {
      if (!current) continue;
      let text = current;
      if (afterComment) {
        newline(level);
        text = text.trimStart();
      }
      // Un texto de varias lineas va tal cual, con sus espacios.
      const parts = text.split("\n");
      for (const part of parts.slice(0, -1)) {
        done.push(row + part);
        row = "";
        column = 0;
      }
      row += parts[parts.length - 1];
      column += parts[parts.length - 1].length;
    } else if (current.type === "concat") {
      for (let index = current.parts.length - 1; index >= 0; index--) stack.push({ level, flat, doc: current.parts[index] });
    } else if (current.type === "indent") stack.push({ level: level + 1, flat, doc: current.content });
    else if (current.type === "group") {
      const content = { level, doc: current.content };
      stack.push({ ...content, flat: !isForced(current) && (flat || fits({ ...content, flat: true }, false)) });
    } else if (current.type === "line") {
      if (!flat) newline(level);
      else if (!afterComment) {
        row += current.flat;
        column += current.flat.length;
      }
    } else if (current.type === "hard") newline(level);
    else if (current.type === "comment") {
      if (afterComment) newline(level);
      row += current.text;
      column += current.text.length;
      afterComment = true;
    } else if (current.type === "pad") {
      if (!afterComment && column + current.size + current.rest <= width) {
        row += " ".repeat(current.size);
        column += current.size;
      }
    } else if (current.type === "fill") {
      // Mira hasta el siguiente corte; dentro, los grupos cuentan enteros.
      const next = stack[stack.length - 1];
      if (!next) continue;
      stack.pop();
      const room = flat || afterComment || fits({ level, flat: false, doc: concat(" ", next.doc) }, true);
      stack.push(next);
      if (room) {
        if (!afterComment) {
          row += " ";
          column += 1;
        }
      } else newline(level);
    }
  }
  return [...done, row.trimEnd()].join("\n");
}
