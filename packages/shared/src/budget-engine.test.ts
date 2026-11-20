import { describe, expect, it } from "vitest";
import { type BudgetMonthEntry, calculateBudgetMonth } from "./budget-engine.ts";

describe("monthly budget", () => {
  const entries: BudgetMonthEntry[] = [
    { month: "2026-03", categoryId: "food", assigned: -100, activity: -50 },
    { month: "2026-01", categoryId: "inflow", assigned: 0, activity: 1000 },
    { month: "2026-01", categoryId: "food", assigned: 400, activity: -100 },
    { month: "2026-01", categoryId: "bills", assigned: 200, activity: -250 },
    { month: "2026-03", categoryId: "bills", assigned: 100, activity: -120 },
    { month: "2026-04", categoryId: "inflow", assigned: 0, activity: 2000 },
    { month: "2026-04", categoryId: "food", assigned: 80, activity: -1000 },
    { month: "2026-05", categoryId: "bills", assigned: -30, activity: 200 },
  ];

  it("shows current cash overspending before taking it from next month's inflow", () => {
    expect(calculateBudgetMonth("2026-01", "inflow", entries)).toEqual({
      readyToAssign: 350,
      assignedInFuture: 50,
      categories: {
        food: { assigned: 400, activity: -100, available: 300 },
        bills: { assigned: 200, activity: -250, available: -50 },
      },
    });
    expect(calculateBudgetMonth("2026-02", "inflow", entries)).toEqual({
      readyToAssign: 300,
      assignedInFuture: 50,
      categories: {
        food: { assigned: 0, activity: 0, available: 300 },
        bills: { assigned: 0, activity: 0, available: 0 },
      },
    });
  });

  it("carries positive balances across empty months and subtracts future assignments without future activity", () => {
    expect(calculateBudgetMonth("2026-03", "inflow", entries)).toEqual({
      readyToAssign: 300,
      assignedInFuture: 50,
      categories: {
        food: { assigned: -100, activity: -50, available: 150 },
        bills: { assigned: 100, activity: -120, available: -20 },
      },
    });
  });

  it("allows assigning more than the available inflow", () => {
    expect(
      calculateBudgetMonth(
        "2026-01",
        "inflow",
        entries.filter((entry) => entry.categoryId === "food"),
      ),
    ).toMatchObject({ readyToAssign: -380, assignedInFuture: -20 });
  });
});

describe("credit card reserves", () => {
  const january: BudgetMonthEntry[] = [
    { month: "2026-01", categoryId: "inflow", assigned: 0, activity: 1000 },
    {
      month: "2026-01",
      categoryId: "food",
      assigned: 500,
      activity: -200,
      creditActivity: new Map([["card", -400]]),
    },
    { month: "2026-01", categoryId: "card", assigned: 50, activity: -100 },
  ];

  it("funds cash expenses first and carries the reserve forward without charging unfunded debt to Ready to Assign", () => {
    const januaryBudget = calculateBudgetMonth("2026-01", "inflow", january);
    expect(januaryBudget.readyToAssign).toBe(450);
    expect(januaryBudget.categories.food).toEqual({
      assigned: 500,
      activity: -600,
      available: -100,
    });
    expect(januaryBudget.categories.card).toEqual({ assigned: 50, activity: 200, available: 250 });

    const february = calculateBudgetMonth("2026-02", "inflow", january);
    expect(february.readyToAssign).toBe(450);
    expect(february.categories.food?.available).toBe(0);
    expect(february.categories.card?.available).toBe(250);
  });

  it("uses debt refunds to reverse unfunded spending before returning funded money to the category", () => {
    const february = calculateBudgetMonth("2026-02", "inflow", [
      ...january,
      {
        month: "2026-02",
        categoryId: "food",
        activity: 0,
        assigned: 0,
        creditActivity: new Map([["card", 175]]),
      },
    ]);
    expect(february.readyToAssign).toBe(450);
    expect(february.categories.food).toEqual({ assigned: 0, activity: 175, available: 75 });
    expect(february.categories.card).toEqual({ assigned: 0, activity: -75, available: 175 });
  });
});
