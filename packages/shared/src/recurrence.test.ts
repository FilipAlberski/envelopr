import { describe, expect, it } from "vitest";
import { nextOccurrence, occurrenceOnOrAfter, occurrencesUntil } from "./recurrence.ts";

describe("recurrence dates", () => {
  it("clips the last day in a short month and returns to the original day", () => {
    expect(nextOccurrence("2028-01-31", "2028-01-31", "monthly")).toBe("2028-02-29");
    expect(nextOccurrence("2028-02-29", "2028-01-31", "monthly")).toBe("2028-03-31");
  });
  it("recovers a leap-day anniversary and follows calendar weeks", () => {
    expect(nextOccurrence("2027-02-28", "2024-02-29", "yearly")).toBe("2028-02-29");
    expect(nextOccurrence("2026-12-28", "2026-12-28", "weekly")).toBe("2027-01-04");
  });
  it("skips to the first occurrence on or after a date", () => {
    expect(occurrenceOnOrAfter("2026-02-28", "2026-01-31", "monthly", "2026-06-15")).toBe(
      "2026-06-30",
    );
    expect(occurrenceOnOrAfter("2026-02-28", "2026-01-31", "monthly", "2026-06-30")).toBe(
      "2026-06-30",
    );
    expect(occurrenceOnOrAfter("2026-12-01", "2026-12-01", "weekly", "2026-11-20")).toBe(
      "2026-12-01",
    );
  });
  it("counts occurrences due up to a date", () => {
    expect(occurrencesUntil("2026-11-21", "weekly", "2026-11-20")).toBe(0);
    expect(occurrencesUntil("2026-11-20", "weekly", "2026-11-20")).toBe(1);
    expect(occurrencesUntil("2026-01-31", "monthly", "2026-11-20")).toBe(10);
  });
});
