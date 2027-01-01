import { browser } from "$app/environment";
import { writable } from "svelte/store";
import { DEFAULT_INDENT_SIZE, type IndentSize, type IndentStyle } from "$lib/sqlIndentationConfig";

const STORAGE_KEY = "khipu:editor-settings:v1";
export const DEFAULT_FORMATTER_LINE_WIDTH = 80;
export const MIN_FORMATTER_LINE_WIDTH = 20;
export const MAX_FORMATTER_LINE_WIDTH = 240;

// Alias al elegir una tabla en el autocompletado: siempre, solo cuando la
// consulta ya tiene otra tabla, o nunca.
export type TableAliasMode = "always" | "multiple" | "never";
const TABLE_ALIAS_MODES: readonly TableAliasMode[] = ["always", "multiple", "never"];

const DEFAULT_TABLE_ALIASES: TableAliasMode = "never";
// Desde la 2, el alias de fabrica es "nunca". Lo guardado antes con "siempre"
// era el valor de fabrica: pasa al nuevo. Desde la 3, el ancho de fabrica es
// 80 y no 60, por lo mismo.
const SETTINGS_VERSION = 3;
const OLD_LINE_WIDTH = 60;

export interface EditorSettings {
  formatterLineWidth: number;
  autoUppercaseKeywords: boolean;
  // Formatear alineando en columnas: los AS de un SELECT y las definiciones
  // de un CREATE TABLE (editor/sqlLayout.ts).
  formatterAlignColumns: boolean;
  tabNavigatesCompletion: boolean;
  indentStyle: IndentStyle;
  indentSize: IndentSize;
  tableAliases: TableAliasMode;
}

function normalizeLineWidth(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_FORMATTER_LINE_WIDTH;
  return Math.min(MAX_FORMATTER_LINE_WIDTH, Math.max(MIN_FORMATTER_LINE_WIDTH, Math.round(value)));
}

function normalizeTableAliases(value: unknown): TableAliasMode {
  return TABLE_ALIAS_MODES.includes(value as TableAliasMode) ? (value as TableAliasMode) : DEFAULT_TABLE_ALIASES;
}

function normalizeIndentStyle(value: unknown): IndentStyle {
  return value === "tabs" ? "tabs" : "spaces";
}

function normalizeIndentSize(value: unknown): IndentSize {
  return value === 4 || value === 8 ? value : DEFAULT_INDENT_SIZE;
}

function defaultEditorSettings(): EditorSettings {
  return {
    formatterLineWidth: DEFAULT_FORMATTER_LINE_WIDTH,
    autoUppercaseKeywords: true,
    formatterAlignColumns: true,
    tabNavigatesCompletion: true,
    indentStyle: "spaces",
    indentSize: DEFAULT_INDENT_SIZE,
    tableAliases: DEFAULT_TABLE_ALIASES,
  };
}

function loadEditorSettings(): EditorSettings {
  if (!browser) return defaultEditorSettings();

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return defaultEditorSettings();
    const parsed = JSON.parse(stored) as Partial<EditorSettings> & { version?: number };
    const factoryAliases = parsed.version === undefined && parsed.tableAliases === "always";
    const factoryWidth = (parsed.version ?? 1) < 3 && parsed.formatterLineWidth === OLD_LINE_WIDTH;
    return {
      formatterLineWidth: factoryWidth ? DEFAULT_FORMATTER_LINE_WIDTH : normalizeLineWidth(parsed.formatterLineWidth),
      autoUppercaseKeywords: parsed.autoUppercaseKeywords !== false,
      formatterAlignColumns: parsed.formatterAlignColumns !== false,
      tabNavigatesCompletion: parsed.tabNavigatesCompletion !== false,
      indentStyle: normalizeIndentStyle(parsed.indentStyle),
      indentSize: normalizeIndentSize(parsed.indentSize),
      tableAliases: factoryAliases ? DEFAULT_TABLE_ALIASES : normalizeTableAliases(parsed.tableAliases),
    };
  } catch {
    return defaultEditorSettings();
  }
}

export const editorSettings = writable<EditorSettings>(loadEditorSettings());

if (browser) {
  editorSettings.subscribe((settings) => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: SETTINGS_VERSION,
          formatterLineWidth: normalizeLineWidth(settings.formatterLineWidth),
          autoUppercaseKeywords: settings.autoUppercaseKeywords,
          formatterAlignColumns: settings.formatterAlignColumns,
          tabNavigatesCompletion: settings.tabNavigatesCompletion,
          indentStyle: normalizeIndentStyle(settings.indentStyle),
          indentSize: normalizeIndentSize(settings.indentSize),
          tableAliases: settings.tableAliases,
        }),
      );
    } catch {
      // El editor sigue funcionando con el valor en memoria si no hay almacenamiento.
    }
  });
}

export function setFormatterLineWidth(value: number): void {
  editorSettings.update((settings) => ({
    ...settings,
    formatterLineWidth: normalizeLineWidth(value),
  }));
}

export function setAutoUppercaseKeywords(enabled: boolean): void {
  editorSettings.update((settings) => ({ ...settings, autoUppercaseKeywords: enabled }));
}

export function setFormatterAlignColumns(enabled: boolean): void {
  editorSettings.update((settings) => ({ ...settings, formatterAlignColumns: enabled }));
}

export function setTabNavigatesCompletion(enabled: boolean): void {
  editorSettings.update((settings) => ({ ...settings, tabNavigatesCompletion: enabled }));
}

export function setIndentStyle(style: IndentStyle): void {
  editorSettings.update((settings) => ({ ...settings, indentStyle: normalizeIndentStyle(style) }));
}

export function setIndentSize(size: IndentSize): void {
  editorSettings.update((settings) => ({ ...settings, indentSize: normalizeIndentSize(size) }));
}

export function setTableAliases(mode: TableAliasMode): void {
  editorSettings.update((settings) => ({ ...settings, tableAliases: normalizeTableAliases(mode) }));
}
