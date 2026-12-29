// El color de un logo monocromo sobre el que eligio el usuario para su conexion.

// Luminancia relativa WCAG de un "#rrggbb".
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

// Blanco, salvo sobre colores claros (amarillo, blanco...), donde va casi
// negro. El umbral favorece al blanco a proposito: comparar contrastes WCAG
// "puros" elige oscuro sobre azules y verdes medios, donde un logo se ve peor
// que en el blanco habitual.
export function readableTextColor(background: string): string {
  return luminance(background) > 0.4 ? "#111827" : "#ffffff";
}
