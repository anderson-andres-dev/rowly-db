// Lo que necesita un constructor para dar las opciones de ECharts.
import type { Translate } from "$lib/i18n";
import type { ShellPalette } from "$lib/theming/palettes";
import type { Dataset } from "../data";
import type { ChartNode } from "../schema";

export interface ChartInput {
  node: ChartNode;
  data: Dataset;
  palette: ShellPalette;
  // chartPalettes del tema.
  colors: string[];
  // Que color lleva cada nombre en el reporte (tonesOf).
  tones?: Map<string, number>;
  font: string;
  locale: string;
  t: Translate;
  // El mes elegido, y si un clic puede elegir otro.
  month: string | null;
  pickable: boolean;
  still: boolean;
}

export interface ChartView extends ChartInput {
  width: number;
  height: number;
}

export interface GeoMap {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: { name: string }; geometry: { type: string; coordinates: unknown } }[];
}

export interface Built {
  option: Record<string, unknown>;
  // Los meses del eje x, para elegir uno con un clic, y como se acierta.
  months?: (string | null)[];
  hit?: "point" | "column";
  // Lo que mide de verdad, si depende del ancho (calendario).
  height?: number;
  // Cuantos elementos se dibujan de los que hay, si no caben todos.
  shown?: [number, number];
  // Solo el coropletico: el mapa que hay que registrar con este nombre.
  map?: GeoMap;
}

// Lo que las filas no dejan dibujar: la pieza lo dice en una linea.
export type Note = "empty" | "negative" | "cycle";
export type Result = Built | { note: Note };

export type Builder = (view: ChartView) => Result;
