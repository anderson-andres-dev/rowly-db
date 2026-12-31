// Los meses de un reporte, como texto AAAA-MM: sin zona horaria de por medio.
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isMonth = (value: string) => MONTH.test(value);

export function shiftMonth(month: string, by: number): string {
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let month = from; month <= to && months.length < 600; month = shiftMonth(month, 1)) months.push(month);
  return months;
}

const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

// "Enero", o "Enero 2026" si la lista cruza de año. "inline", dentro de una
// frase: con la mayuscula que lleve en ese idioma.
export function monthName(month: string, locale: string, style: "long" | "short" | "inline" | "shortInline" = "long", year = false): string {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));
  const name = new Intl.DateTimeFormat(locale, { month: style.startsWith("short") ? "short" : "long", timeZone: "UTC" }).format(date).replace(/\.$/, "");
  const cased = style.endsWith("nline") ? name : capital(name);
  return year ? `${cased} ${month.slice(0, 4)}` : cased;
}
