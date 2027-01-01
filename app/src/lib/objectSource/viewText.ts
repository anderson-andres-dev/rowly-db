// El servidor no guarda el formato de una vista: la devuelve en una linea o con
// su propio sangrado. Se muestra con el del editor, la cabecera aparte.
import { formatSqlText } from "$lib/editor/formatter";
import type { SqlProfile } from "$lib/engines";
import type { EditorSettings } from "$lib/stores/editorSettings";

const NAME = "`(?:[^`]|``)+`";
const ONE_LINE = new RegExp(`^(CREATE\\b.*?\\sVIEW\\s+(?:${NAME}\\.)?${NAME}(?:\\s*\\([^)]*\\))?\\s+AS)\\s+(.+?)(\\s+WITH\\s+(?:CASCADED|LOCAL)\\s+CHECK\\s+OPTION)?$`, "i");
// Armado por el motor (crates/engine, object_source.rs): cabecera, AS y cuerpo.
const ASSEMBLED = /^(CREATE\b[\s\S]*? AS)\n([\s\S]+?)(\nWITH NO DATA)?$/;
// Lo unico que puede cambiar el formato.
const words = (sql: string) => sql.replace(/\s+/g, "").toLowerCase();

export type FormatSettings = Pick<EditorSettings, "formatterLineWidth" | "formatterAlignColumns" | "indentStyle" | "indentSize" | "autoUppercaseKeywords">;

export async function readableView(source: string, engine: SqlProfile, settings: FormatSettings): Promise<string> {
  const parts = (source.includes("\n") ? ASSEMBLED : ONE_LINE).exec(source);
  if (!parts) return source;
  const [, head, body, tail] = parts;
  const { text } = await formatSqlText(
    body,
    engine,
    settings.formatterLineWidth,
    settings.formatterAlignColumns,
    settings.indentStyle,
    settings.indentSize,
    settings.autoUppercaseKeywords,
  );
  return [head, words(text) === words(body) ? text.trimEnd() : body, tail?.trim()].filter(Boolean).join("\n");
}
