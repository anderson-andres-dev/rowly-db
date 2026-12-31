import type { Text } from "@codemirror/state";

// Las tablas y vistas que crea el documento (CREATE [TEMPORARY] TABLE tmp):
// existen aunque el catalogo no las tenga, y el analisis no las marca como
// inexistentes (`CatalogView::created` en crates/engine). Se busca linea por
// linea, con la siguiente pegada (el nombre puede ir abajo); lo que caiga en
// una cadena o un comentario solo hace que no se marque una tabla: nunca un
// error de mas.

const CREATE =
  /\bcreate\s+(?:or\s+replace\s+)?(?:(?:global|local)\s+)?(?:temp(?:orary)?\s+)?(?:materialized\s+)?(?:table|view)\s+(?:if\s+not\s+exists\s+)?((?:[`"[]?[\w$]+[`"\]]?\s*\.\s*)?[`"[]?[\w$]+[`"\]]?)/gi;
const MENTIONS_CREATE = /create/i;

function lastPart(name: string): string {
  const parts = name.split(".");
  return parts[parts.length - 1].trim().replace(/^[`"[]|[`"\]]$/g, "");
}

// Lo que aporta cada trozo del documento. CodeMirror conserva los trozos que no
// se tocan: tras editar solo se vuelve a leer el cambiado, no las 100 000 lineas.
interface Part {
  names: string[];
  first: string;
  last: string;
}
const parts = new WeakMap<Text, Part>();

function namesIn(text: string): string[] {
  return MENTIONS_CREATE.test(text) ? [...text.matchAll(CREATE)].map((match) => lastPart(match[1])) : [];
}

// Una linea que nombra create, con la siguiente pegada.
const across = (line: string, next: string) => (MENTIONS_CREATE.test(line) ? namesIn(`${line} ${next}`) : []);

function partOf(doc: Text): Part {
  const known = parts.get(doc);
  if (known) return known;
  const names: string[] = [];
  let first: string | null = null;
  let last = "";
  const join = (from: string, to: string) => {
    if (first === null) first = from;
    else names.push(...across(last, from));
    last = to;
  };
  if (doc.children) {
    for (const child of doc.children) {
      const part = partOf(child);
      names.push(...part.names);
      join(part.first, part.last);
    }
  } else for (const line of doc.iterLines()) join(line, line);
  const part = { names, first: first ?? "", last };
  parts.set(doc, part);
  return part;
}

export function createdTables(doc: Text): string[] {
  const { names, last } = partOf(doc);
  return [...new Set([...names, ...namesIn(last)])].sort();
}
