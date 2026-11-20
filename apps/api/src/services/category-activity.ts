import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/index.ts";
import { accounts, subtransactions, transactions } from "../db/schema.ts";

const activityMonth = sql<string>`to_char(${transactions.date}, 'YYYY-MM')`;

export async function categoryActivity(db: DbOrTx, scope: ReturnType<typeof and>, byMonth = false) {
  const month = byMonth ? activityMonth : sql<string>`''::text`;
  return Promise.all([
    db
      .select({
        categoryId: transactions.categoryId,
        month,
        amount: sql<number>`sum(${transactions.amount})::bigint`.mapWith(Number),
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(scope, isNotNull(transactions.categoryId)))
      .groupBy(transactions.categoryId, ...(byMonth ? [month] : [])),
    db
      .select({
        categoryId: subtransactions.categoryId,
        month,
        amount: sql<number>`sum(${subtransactions.amount})::bigint`.mapWith(Number),
      })
      .from(subtransactions)
      .innerJoin(transactions, eq(transactions.id, subtransactions.transactionId))
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(scope, isNotNull(subtransactions.categoryId)))
      .groupBy(subtransactions.categoryId, ...(byMonth ? [month] : [])),
  ]);
}
