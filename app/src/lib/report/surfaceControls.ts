// Lo que la vista de un reporte o explicacion abierta sabe hacer, para pedirlo
// desde fuera (el agente). Lo registra la superficie montada; sin ella no hay
// nada que exportar ni imprimir.
export interface SurfaceControls {
  // Abre el dialogo de guardar.
  exportHtml(): void;
  // Abre el dialogo de imprimir del sistema.
  print(): void;
}

const mounted = new Map<string, SurfaceControls>();

export function registerSurfaceControls(surfaceId: string, controls: SurfaceControls): () => void {
  mounted.set(surfaceId, controls);
  return () => {
    if (mounted.get(surfaceId) === controls) mounted.delete(surfaceId);
  };
}

export const surfaceControls = (surfaceId: string): SurfaceControls | undefined => mounted.get(surfaceId);
