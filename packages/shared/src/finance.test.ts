import { describe, expect, it } from "vitest";
import { isIsoDate, todayIso } from "./date.ts";
import { transactionShapeErrors } from "./finance.ts";
import { createTransactionSchema } from "./schemas.ts";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";

describe("isIsoDate", () => {
  it("accepts real calendar dates only", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-1-01")).toBe(false);
  });

  it("formats today in local time", () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("transactionShapeErrors", () => {
  it("accepts a plain expense", () => {
    expect(transactionShapeErrors({ accountId: A, amount: -100, categoryId: C })).toEqual([]);
  });

  it("rejects payees and splits on transfers", () => {
    expect(
      transactionShapeErrors({
        accountId: A,
        amount: -100,
        transferAccountId: B,
        payeeName: "Shop",
        subtransactions: [{ amount: -100 }],
      }),
    ).toEqual(expect.arrayContaining(["transfer_with_payee", "transfer_with_split"]));
    expect(transactionShapeErrors({ accountId: A, amount: 1, transferAccountId: A })).toContain(
      "transfer_to_self",
    );
  });

  it("requires splits to add up and have at least two lines", () => {
    const ok = transactionShapeErrors({
      accountId: A,
      amount: -1000,
      subtransactions: [
        { amount: -600, categoryId: C },
        { amount: -400, categoryId: C },
      ],
    });
    expect(ok).toEqual([]);
    expect(
      transactionShapeErrors({
        accountId: A,
        amount: -1000,
        categoryId: C,
        subtransactions: [{ amount: -999 }],
      }),
    ).toEqual(["split_too_few", "split_sum_mismatch", "split_with_category"]);
  });
});

describe("createTransactionSchema", () => {
  it("rejects fractional amounts and invalid dates", () => {
    const base = { accountId: A, date: "2026-11-20", amount: -1250 };
    expect(createTransactionSchema.safeParse(base).success).toBe(true);
    expect(createTransactionSchema.safeParse({ ...base, amount: -12.5 }).success).toBe(false);
    expect(createTransactionSchema.safeParse({ ...base, date: "2026-11-31" }).success).toBe(false);
  });
});
