import {
  addMonths,
  type BudgetAuditEntryDto,
  type BudgetReportsDto,
  currentMonth,
  idSchema,
  monthRange,
  monthSchema,
} from "@envelopr/shared";
import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../context.ts";
import { accounts, auditLog, categories, payees, transactions, user } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { badRequest } from "../lib/errors.ts";
import { categoryActivity } from "../services/category-activity.ts";

type Params = { Params: { budgetId: string } };
const reportsQuery = z.object({
  month: monthSchema.optional(),
  months: z.coerce.number().int().min(1).max(24).default(12),
});
const auditQuery = z.object({ after: idSchema.optional() });
const auditPageSize = 30;

export async function insightsRoutes(
  app: FastifyInstance,
  { db, guards }: AppDeps & { guards: Guards },
) {
  const viewer = guards.requireBudgetRole("viewer");
  const base = "/api/budgets/:budgetId";
  app.get<Params>(
    `${base}/reports`,
    { preHandler: viewer },
    async (request): Promise<BudgetReportsDto> => {
      const { budgetId } = request.params;
      const input = reportsQuery.parse(request.query);
      const last = input.month ?? currentMonth();
      const first = addMonths(last, 1 - input.months);
      if (first < "0001-01") throw badRequest("Nieprawidłowy zakres raportu");
      const { start } = monthRange(first);
      const { end } = monthRange(last);
      const scope = and(eq(transactions.budgetId, budgetId), lt(transactions.date, end));
      const period = sql<string>`case when ${transactions.date} < ${start}::date then '' else to_char(${transactions.date}, 'YYYY-MM') end`;
      const target = alias(accounts, "transfer_target");
      const operatingFlow = sql`${transactions.date} >= ${start}::date and ${accounts.onBudget}
      and coalesce(${target.onBudget}, false) = false and ${payees.systemKind} is null`;
      const [activity, names, flow] = await db.transaction(
        (tx) =>
          Promise.all([
            categoryActivity(
              tx,
              and(scope, eq(accounts.onBudget, true), gte(transactions.date, start)),
            ),
            tx
              .select({ id: categories.id, name: categories.name })
              .from(categories)
              .where(
                and(
                  eq(categories.budgetId, budgetId),
                  isNull(categories.systemKind),
                  isNull(categories.paymentAccountId),
                ),
              ),
            tx
              .select({
                month: period,
                movement: sql`sum(${transactions.amount})`.mapWith(Number),
                income:
                  sql`coalesce(sum(${transactions.amount}) filter (where ${operatingFlow} and ${transactions.amount} > 0), 0)`.mapWith(
                    Number,
                  ),
                expense:
                  sql`coalesce(-sum(${transactions.amount}) filter (where ${operatingFlow} and ${transactions.amount} < 0), 0)`.mapWith(
                    Number,
                  ),
              })
              .from(transactions)
              .innerJoin(accounts, eq(accounts.id, transactions.accountId))
              .leftJoin(target, eq(target.id, transactions.transferAccountId))
              .leftJoin(payees, eq(payees.id, transactions.payeeId))
              .where(scope)
              .groupBy(sql.raw("1")),
          ]),
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      const netByCategory = new Map<string, number>();
      for (const row of activity.flat())
        if (row.categoryId) {
          netByCategory.set(row.categoryId, (netByCategory.get(row.categoryId) ?? 0) - row.amount);
        }
      const spending = names
        .map(({ id, name }) => ({ categoryId: id, name, amount: netByCategory.get(id) ?? 0 }))
        .filter(({ amount }) => amount > 0)
        .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
      const flowByMonth = new Map(flow.map((row) => [row.month, row]));
      let netWorth = flowByMonth.get("")?.movement ?? 0;
      const months = Array.from({ length: input.months }, (_, offset) => {
        const month = addMonths(first, offset);
        const row = flowByMonth.get(month);
        netWorth += row?.movement ?? 0;
        return { month, income: row?.income ?? 0, expense: row?.expense ?? 0, netWorth };
      });
      return { spending, months };
    },
  );
  app.get<Params>(`${base}/audit`, { preHandler: viewer }, async (request) => {
    const { after } = auditQuery.parse(request.query);
    const { budgetId } = request.params;
    const anchor = alias(auditLog, "audit_cursor");
    const position = db
      .select({ createdAt: anchor.createdAt, id: anchor.id })
      .from(anchor)
      .where(and(eq(anchor.id, after ?? budgetId), eq(anchor.budgetId, budgetId)));
    const rows = await db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        author: user.name,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .leftJoin(user, eq(user.id, auditLog.userId))
      .where(
        and(
          eq(auditLog.budgetId, budgetId),
          after ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (${position})` : undefined,
        ),
      )
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(auditPageSize + 1);
    const entries: BudgetAuditEntryDto[] = rows
      .slice(0, auditPageSize)
      .map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
    return {
      entries,
      nextCursor: rows.length > auditPageSize ? (entries.at(-1)?.id ?? null) : null,
    };
  });
}
