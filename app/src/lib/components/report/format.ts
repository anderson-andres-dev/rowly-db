// Los numeros de un reporte: enteros a partir de mil, con decimales si no.
// Siempre con separador: el español no lo pone en 1954 y si en 13.559.
export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { useGrouping: "always", maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2 }).format(value);
}

export const withUnit = (label: string, unit?: string) => (unit ? `${label} (${unit})` : label);
