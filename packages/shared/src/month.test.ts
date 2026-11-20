import { describe, expect, it } from "vitest";
import { addMonths, currentMonth, isMonth, monthOf, monthRange } from "./month.ts";

describe("month helpers", () => {
  it("validates", () => {
    expect(isMonth("2026-11")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
    expect(isMonth("2026-1")).toBe(false);
  });

  it("adds months across year boundaries", () => {
    expect(addMonths("2026-11", 1)).toBe("2026-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-03", -15)).toBe("2024-12");
  });

  it("derives months from dates", () => {
    expect(monthOf("2026-11-20")).toBe("2026-11");
    expect(currentMonth(new Date(2026, 10, 20))).toBe("2026-11");
    expect(monthRange("2026-12")).toEqual({ start: "2026-12-01", end: "2027-01-01" });
  });
});
