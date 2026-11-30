const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const TOKENS: Readonly<Record<string, (date: Date) => string>> = {
  YYYY: (date) => String(date.getFullYear()).padStart(4, "0"),
  YY: (date) => pad(date.getFullYear() % 100),
  Q: (date) => String(Math.floor(date.getMonth() / 3) + 1),
  MMMM: (date) => MONTHS[date.getMonth()] ?? "",
  MMM: (date) => (MONTHS[date.getMonth()] ?? "").slice(0, 3),
  MM: (date) => pad(date.getMonth() + 1),
  M: (date) => String(date.getMonth() + 1),
  DDDD: (date) => String(dayOfYear(date)).padStart(3, "0"),
  DDD: (date) => String(dayOfYear(date)),
  DD: (date) => pad(date.getDate()),
  Do: (date) => ordinal(date.getDate()),
  D: (date) => String(date.getDate()),
  dddd: (date) => DAYS[date.getDay()] ?? "",
  ddd: (date) => (DAYS[date.getDay()] ?? "").slice(0, 3),
  dd: (date) => (DAYS[date.getDay()] ?? "").slice(0, 2),
  d: (date) => String(date.getDay()),
  E: (date) => String(date.getDay() === 0 ? 7 : date.getDay()),
  GGGG: (date) => String(isoWeek(date).year),
  WW: (date) => pad(isoWeek(date).week),
  W: (date) => String(isoWeek(date).week),
  HH: (date) => pad(date.getHours()),
  H: (date) => String(date.getHours()),
  hh: (date) => pad(twelve(date)),
  h: (date) => String(twelve(date)),
  mm: (date) => pad(date.getMinutes()),
  m: (date) => String(date.getMinutes()),
  ss: (date) => pad(date.getSeconds()),
  s: (date) => String(date.getSeconds()),
  A: (date) => (date.getHours() < 12 ? "AM" : "PM"),
  a: (date) => (date.getHours() < 12 ? "am" : "pm"),
  X: (date) => String(Math.floor(date.getTime() / 1000)),
  x: (date) => String(date.getTime()),
};

const PATTERN = new RegExp(
  `\\[[^\\]]*\\]|${Object.keys(TOKENS)
    .sort((left, right) => right.length - left.length)
    .join("|")}`,
  "gu",
);

export function formatDate(date: Date, format: string): string {
  return format.replace(PATTERN, (token) => (token.startsWith("[") ? token.slice(1, -1) : (TOKENS[token]?.(date) ?? token)));
}

export function parseDay(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text.trim());
  if (match === null) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.getDate() === Number(match[3]) && date.getMonth() === Number(match[2]) - 1 ? date : null;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function twelve(date: Date): number {
  return date.getHours() % 12 === 0 ? 12 : date.getHours() % 12;
}

function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${String(day)}th`;
  const suffix = day % 10 === 1 ? "st" : day % 10 === 2 ? "nd" : day % 10 === 3 ? "rd" : "th";
  return `${String(day)}${suffix}`;
}

function dayOfYear(date: Date): number {
  return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 1)) / 86_400_000) + 1;
}

function isoWeek(date: Date): { readonly year: number; readonly week: number } {
  const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const weekday = day.getUTCDay() === 0 ? 7 : day.getUTCDay();
  day.setUTCDate(day.getUTCDate() + 4 - weekday);
  const year = day.getUTCFullYear();
  const week = Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return { year, week };
}
