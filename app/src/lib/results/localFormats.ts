// Como la gente escribe numeros y fechas ("24,99", "$ 1.250,50",
// "31/12/1990", "hoy"), a la forma que entiende la base. Solo lo que tiene una unica
// lectura: "1.250" o "05/06/2026" se dejan como estan, y cellTypes.ts los
// marca para que el usuario decida.

const FRACTIONAL = /^(decimal|numeric|dec|fixed|float|double|real)/i;
const WHOLE = /^(tiny|small|medium|big)?int/i;
const DATED = /^(date|timestamp)/i;

export function localValue(text: string, dataType: string): string {
  const type = dataType.trim();
  if (FRACTIONAL.test(type) || WHOLE.test(type)) return localNumber(text) ?? text;
  if (DATED.test(type)) return localDate(text) ?? spokenDate(text, /^date$/i.test(type)) ?? text;
  return text;
}

function localNumber(text: string): string | null {
  const bare = text.trim().replace(/^([+-]?)\s*(?:\p{Sc}|USD|EUR)\s*/iu, "$1").replace(/\s*(?:\p{Sc}|USD|EUR)$/iu, "").replace(/(?<=\d)[\s\u00a0\u202f'’](?=\d{3})/g, "");
  if (!/^[+-]?\d[\d.,]*$/.test(bare)) return null;
  const dots = bare.split(".").length - 1;
  const commas = bare.split(",").length - 1;
  if (commas === 0 && dots <= 1) return bare;
  const decimal = dots > 0 && commas > 0 ? (bare.lastIndexOf(",") > bare.lastIndexOf(".") ? "," : ".") : dots + commas === 1 ? "," : null;
  const thousands = decimal === "," ? "." : decimal === "." ? "," : dots > 0 ? "." : ",";
  const [whole, fraction, ...more] = decimal ? bare.split(decimal) : [bare];
  const groups = whole.replace(/^[+-]/, "").split(thousands);
  if (more.length > 0 || fraction?.includes(thousands) || !groups.every((group, index) => (index === 0 ? group.length <= 3 || groups.length === 1 : group.length === 3))) return null;
  // Una sola coma y tres cifras: mil doscientos cincuenta, o uno con veinticinco.
  if (dots === 0 && commas === 1 && fraction!.length === 3) return null;
  return `${whole.startsWith("-") ? "-" : ""}${groups.join("")}${fraction ? `.${fraction}` : ""}`;
}

// La fecha de hoy y la hora de ahora, dichas en los idiomas de la app.
const TODAY = /^(hoy|today|hoje|aujourd['’]hui|heute)$/i;
const NOW = /^(ahora|now|agora|maintenant|jetzt)$/i;
const two = (value: number) => String(value).padStart(2, "0");

function spokenDate(text: string, dateOnly: boolean): string | null {
  const word = text.trim();
  if (!TODAY.test(word) && !NOW.test(word)) return null;
  const at = new Date();
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  if (dateOnly) return day;
  return `${day} ${NOW.test(word) ? [at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(":") : "00:00:00"}`;
}

function localDate(text: string): string | null {
  const match = /^\s*(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(\s+\d.*)?$/.exec(text);
  if (!match) return null;
  const [a, b] = [Number(match[1]), Number(match[3])];
  if (a <= 12 && b <= 12 && a !== b) return null;
  const [day, month] = b > 12 ? [b, a] : [a, b];
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  return `${match[4]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}${match[5] ? ` ${match[5].trim()}` : ""}`;
}
