/** A budget month in the form "YYYY-MM". */
export type Month = `${number}-${string}`;

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isMonth(value: string): value is Month {
  return MONTH_RE.test(value);
}

export function parseMonth(value: string): { year: number; month: number } {
  const m = MONTH_RE.exec(value);
  if (!m) throw new Error(`Invalid month: ${value}`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

export function formatMonth(year: number, month: number): Month {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}` as Month;
}

export function addMonths(value: string, delta: number): Month {
  const { year, month } = parseMonth(value);
  const index = year * 12 + (month - 1) + delta;
  return formatMonth(Math.floor(index / 12), (((index % 12) + 12) % 12) + 1);
}

export function monthOf(date: Date | string): Month {
  if (typeof date === "string") {
    if (!/^\d{4}-\d{2}-\d{2}/.test(date)) throw new Error(`Invalid date: ${date}`);
    return date.slice(0, 7) as Month;
  }
  return formatMonth(date.getFullYear(), date.getMonth() + 1);
}

export function currentMonth(now: Date = new Date()): Month {
  return monthOf(now);
}

/** Inclusive first day and exclusive first day of next month, as ISO dates. */
export function monthRange(value: string): { start: string; end: string } {
  return { start: `${value}-01`, end: `${addMonths(value, 1)}-01` };
}

/** Whole months from a to b (b − a); negative when b is earlier. */
export function monthsBetween(a: string, b: string): number {
  const x = parseMonth(a);
  const y = parseMonth(b);
  return (y.year - x.year) * 12 + (y.month - x.month);
}
