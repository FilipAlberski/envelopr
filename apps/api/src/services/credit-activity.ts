import { type BudgetMonthEntry, monthOf } from "@envelopr/shared";
import { and, eq, inArray, lt } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DbOrTx } from "../db/index.ts";
import { accounts, subtransactions, transactions } from "../db/schema.ts";

type Entry = BudgetMonthEntry & { creditActivity: Map<string, number> };

interface CreditActivityOptions {
  budgetId: string;
  endDate: string;
  inflowId: string;
  payments: Map<string, string>;
  entry: (categoryId: string, month: string) => Entry;
}

export async function addCreditActivity(
  db: DbOrTx,
  { budgetId, endDate, inflowId, payments, entry }: CreditActivityOptions,
) {
  if (!payments.size) return;
  const transferAccount = alias(accounts, "transfer_account");
  const rows = await db
    .select({
      accountId: transactions.accountId,
      date: transactions.date,
      amount: transactions.amount,
      categoryId: transactions.categoryId,
      transferOnBudget: transferAccount.onBudget,
      transferType: transferAccount.type,
      lineId: subtransactions.id,
      lineCategoryId: subtransactions.categoryId,
      lineAmount: subtransactions.amount,
    })
    .from(transactions)
    .leftJoin(transferAccount, eq(transferAccount.id, transactions.transferAccountId))
    .leftJoin(subtransactions, eq(subtransactions.transactionId, transactions.id))
    .where(
      and(
        eq(transactions.budgetId, budgetId),
        inArray(transactions.accountId, [...payments.keys()]),
        lt(transactions.date, endDate),
      ),
    )
    .orderBy(transactions.date, transactions.createdAt, transactions.id, subtransactions.sortOrder);

  const balances = new Map<string, number>();
  for (const row of rows) {
    const paymentId = payments.get(row.accountId);
    if (!paymentId) continue;
    const month = monthOf(row.date);
    const amount = row.lineAmount ?? row.amount;
    const before = balances.get(row.accountId) ?? 0;
    const after = before + amount;
    balances.set(row.accountId, after);

    // A positive credit-card balance is cash. Only the remainder changes debt.
    const cash = Math.max(0, after) - Math.max(0, before);
    const credit = amount - cash;
    if (row.transferOnBudget) {
      if (credit > 0 || row.transferType === "credit_card") {
        entry(paymentId, month).activity -= credit;
      } else {
        // A cash advance creates spendable cash and debt to budget for separately.
        entry(inflowId, month).activity -= credit;
      }
      continue;
    }

    const categoryId = row.lineId ? row.lineCategoryId : row.categoryId;
    if (!categoryId) continue;
    const category = entry(categoryId, month);
    category.activity += cash;
    if (categoryId !== inflowId && credit !== 0) {
      category.creditActivity.set(
        paymentId,
        (category.creditActivity.get(paymentId) ?? 0) + credit,
      );
    }
  }
}
