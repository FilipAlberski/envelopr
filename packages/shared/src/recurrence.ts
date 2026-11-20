import { addMonths, isMonth, monthOf, parseMonth } from "./month.ts";

export const recurrenceIntervals = ["weekly", "monthly", "yearly"] as const;
export type RecurrenceInterval = (typeof recurrenceIntervals)[number];

/** Month/year recurrences keep the original day when a short month has clipped it. */
export function nextOccurrence(current: string, start: string, interval: RecurrenceInterval) {
  if (interval === "weekly") {
    const date = new Date(`${current}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 7);
    return date.toISOString().slice(0, 10);
  }
  const month = addMonths(monthOf(current), interval === "monthly" ? 1 : 12);
  if (!isMonth(month)) return "";
  const { year, month: number } = parseMonth(month);
  const end = new Date(Date.UTC(year, number, 0));
  const day = Math.min(Number(start.slice(8)), end.getUTCDate());
  return `${month}-${String(day).padStart(2, "0")}`;
}

/** The first occurrence on or after `date`, continuing the series from `current`. */
export function occurrenceOnOrAfter(
  current: string,
  start: string,
  interval: RecurrenceInterval,
  date: string,
) {
  let next = current;
  while (next && next < date) next = nextOccurrence(next, start, interval);
  return next;
}

/** How many occurrences from `start` fall on or before `date` (posted at once when saved). */
export function occurrencesUntil(start: string, interval: RecurrenceInterval, date: string) {
  let count = 0;
  for (let next = start; next && next <= date; next = nextOccurrence(next, start, interval)) {
    count++;
  }
  return count;
}
