import { isIsoDate, nextOccurrence } from "@envelopr/shared";
import { and, asc, eq, lte } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { accounts, schedules, transactions } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { createTransaction } from "./ledger.ts";

export async function postDueSchedules(
  db: Db,
  today: string,
  onError: (id: string, error: unknown) => void,
) {
  const due = await db
    .select({ id: schedules.id, accountId: schedules.accountId, budgetId: schedules.budgetId })
    .from(schedules)
    .innerJoin(accounts, eq(accounts.id, schedules.accountId))
    .where(
      and(eq(schedules.enabled, true), lte(schedules.nextDate, today), eq(accounts.closed, false)),
    )
    .orderBy(asc(schedules.nextDate), asc(schedules.id));

  for (const { id, accountId, budgetId } of due) {
    try {
      // Bound catch-up work per schedule while preserving the original transaction dates.
      for (let index = 0; index < 24; index++) {
        const posted = await db.transaction(async (tx) => {
          const [account] = await tx
            .select({ closed: accounts.closed })
            .from(accounts)
            .where(and(eq(accounts.budgetId, budgetId), eq(accounts.id, accountId)))
            .for("no key update");
          if (!account || account.closed) return false;
          const [schedule] = await tx
            .select()
            .from(schedules)
            .where(
              and(
                eq(schedules.id, id),
                eq(schedules.accountId, accountId),
                eq(schedules.enabled, true),
                lte(schedules.nextDate, today),
              ),
            )
            .for("update");
          if (!schedule) return false;
          const importId = `schedule:${id}:${schedule.nextDate}`;
          const [existing] = await tx
            .select({ id: transactions.id })
            .from(transactions)
            .where(
              and(
                eq(transactions.budgetId, schedule.budgetId),
                eq(transactions.importId, importId),
              ),
            );
          if (!existing) {
            const transactionId = await createTransaction(
              tx,
              schedule.budgetId,
              null,
              {
                accountId: schedule.accountId,
                date: schedule.nextDate,
                amount: schedule.amount,
                categoryId: schedule.categoryId,
                payeeName: schedule.payeeName,
                memo: schedule.memo,
              },
              { source: "scheduled", importId },
            );
            await audit(tx, {
              budgetId: schedule.budgetId,
              userId: null,
              action: "transaction.scheduled",
              entityType: "transaction",
              entityId: transactionId,
              data: { scheduleId: id, date: schedule.nextDate, amount: schedule.amount },
            });
          }
          const nextDate = nextOccurrence(schedule.nextDate, schedule.startDate, schedule.interval);
          await tx
            .update(schedules)
            .set(isIsoDate(nextDate) ? { nextDate } : { enabled: false })
            .where(eq(schedules.id, id));
          return true;
        });
        if (!posted) break;
      }
    } catch (error) {
      onError(id, error);
    }
  }
}
