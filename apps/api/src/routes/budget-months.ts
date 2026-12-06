import { randomUUID } from "node:crypto";
import {
  type BudgetMonthDto,
  type BudgetMonthEntry,
  bulkAssignmentsSchema,
  calculateBudgetMonth,
  goalForMonth,
  monthRange,
  monthSchema,
  updateAssignmentsSchema,
} from "@envelopr/shared";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import type { DbOrTx } from "../db/index.ts";
import { accounts, categories, categoryMonths, transactions } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";

import { categoryActivity } from "../services/category-activity.ts";
import { addCreditActivity } from "../services/credit-activity.ts";

export async function loadMonth(
  db: DbOrTx,
  budgetId: string,
  month: string,
): Promise<BudgetMonthDto> {
  const endDate = monthRange(month).end;
  const [cats, assignments, activity] = await Promise.all([
    db
      .select({
        id: categories.id,
        kind: categories.systemKind,
        card: categories.paymentAccountId,
        monthlyGoal: categories.monthlyGoal,
        goalTarget: categories.goalTarget,
        goalMonth: categories.goalMonth,
      })
      .from(categories)
      .where(eq(categories.budgetId, budgetId)),
    db
      .select({
        categoryId: categoryMonths.categoryId,
        month: categoryMonths.month,
        assigned: categoryMonths.assigned,
        version: categoryMonths.version,
      })
      .from(categoryMonths)
      .innerJoin(categories, eq(categories.id, categoryMonths.categoryId))
      .where(eq(categories.budgetId, budgetId)),
    // Includes future months: the engine uses their income to offset future assignments.
    categoryActivity(
      db,
      and(
        eq(transactions.budgetId, budgetId),
        eq(accounts.onBudget, true),
        ne(accounts.type, "credit_card"),
      ),
      true,
    ),
  ]);
  const entries = new Map<string, BudgetMonthEntry & { creditActivity: Map<string, number> }>();
  function entry(categoryId: string, period: string) {
    const key = `${categoryId}:${period}`;
    const existing = entries.get(key);
    if (existing) return existing;
    const value = {
      categoryId,
      month: period,
      assigned: 0,
      activity: 0,
      creditActivity: new Map<string, number>(),
    };
    entries.set(key, value);
    return value;
  }
  const versions = new Map<string, string>();
  const assignedBefore = new Map<string, number>();
  for (const row of assignments) {
    entry(row.categoryId, row.month).assigned = row.assigned;
    if (row.month === month) versions.set(row.categoryId, row.version);
    if (row.month < month) {
      assignedBefore.set(row.categoryId, (assignedBefore.get(row.categoryId) ?? 0) + row.assigned);
    }
  }
  for (const row of activity.flat()) {
    if (row.categoryId) entry(row.categoryId, row.month).activity += row.amount;
  }
  const inflowId = cats.find((cat) => cat.kind === "inflow")?.id ?? "";
  const payments = new Map<string, string>();
  for (const { id, card } of cats) {
    if (card) payments.set(card, id);
  }
  await addCreditActivity(db, { budgetId, endDate, inflowId, payments, entry });
  const result = calculateBudgetMonth(month, inflowId, [...entries.values()]);
  return {
    readyToAssign: result.readyToAssign,
    assignedInFuture: result.assignedInFuture,
    categories: Object.fromEntries(
      cats
        .filter((cat) => !cat.kind)
        .map((cat) => [
          cat.id,
          {
            ...(result.categories[cat.id] ?? { assigned: 0, activity: 0, available: 0 }),
            version: versions.get(cat.id) ?? null,
            goal: goalForMonth(cat, month, assignedBefore.get(cat.id) ?? 0),
          },
        ]),
    ),
  };
}

type AssignmentChange = { categoryId: string; assigned: number; version: string | null };

/**
 * Locks the categories (stable order, also when no assignment exists yet) and checks that
 * every change was based on the current version. Returns the current assignments.
 */
export async function lockAssignments(
  tx: DbOrTx,
  budgetId: string,
  period: string,
  changes: AssignmentChange[],
) {
  const ids = changes.map((row) => row.categoryId);
  const locked = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.budgetId, budgetId),
        inArray(categories.id, ids),
        isNull(categories.systemKind),
      ),
    )
    .orderBy(categories.id)
    .for("update");
  if (locked.length !== changes.length) throw notFound("Nie znaleziono kategorii");
  const previous = await tx
    .select()
    .from(categoryMonths)
    .where(and(eq(categoryMonths.month, period), inArray(categoryMonths.categoryId, ids)));
  const byId = new Map(previous.map((row) => [row.categoryId, row]));
  if (changes.some((row) => row.version !== (byId.get(row.categoryId)?.version ?? null))) {
    throw conflict(
      "Przydział zmienił się w międzyczasie. Sprawdź aktualne kwoty.",
      "assignment_conflict",
    );
  }
  return byId;
}

export async function writeAssignments(tx: DbOrTx, period: string, changes: AssignmentChange[]) {
  for (const { categoryId, assigned } of changes) {
    const version = randomUUID();
    await tx
      .insert(categoryMonths)
      .values({ categoryId, month: period, assigned, version })
      .onConflictDoUpdate({
        target: [categoryMonths.categoryId, categoryMonths.month],
        set: { assigned, version },
      });
  }
}

type Params = { Params: { budgetId: string; month: string } };

export async function budgetMonthRoutes(app: FastifyInstance, deps: AppDeps & { guards: Guards }) {
  const { db, guards } = deps;
  const path = "/api/budgets/:budgetId/months/:month";
  app.get<Params>(path, { preHandler: guards.requireBudgetRole("viewer") }, (request) => {
    const { budgetId, month } = request.params;
    const period = monthSchema.parse(month);
    return db.transaction((tx) => loadMonth(tx, budgetId, period), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
  });
  app.patch<Params>(
    path,
    { preHandler: guards.requireBudgetRole("editor") },
    async (request, reply) => {
      const { budgetId, month } = request.params;
      const period = monthSchema.parse(month);
      const changes = updateAssignmentsSchema.parse(request.body);
      await db.transaction(async (tx) => {
        const byId = await lockAssignments(tx, budgetId, period, changes);
        if (changes.length === 2) {
          const deltas = changes.map(
            (row) => BigInt(row.assigned) - BigInt(byId.get(row.categoryId)?.assigned ?? 0),
          );
          const [first = 0n, second = 0n] = deltas;
          const source = changes[first < 0n ? 0 : 1];
          if (!source || first + second !== 0n || first === 0n) {
            throw badRequest("Przeniesienie musi zachować łączną kwotę przydziałów");
          }
          const { categories: balances } = await loadMonth(tx, budgetId, period);
          const amount = first > 0n ? first : second;
          if (amount > BigInt(balances[source.categoryId]?.available ?? 0)) {
            throw conflict(
              "W kategorii źródłowej nie ma wystarczających środków",
              "assignment_conflict",
            );
          }
        }
        await writeAssignments(tx, period, changes);
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: changes.length === 2 ? "assignment.move" : "assignment.update",
          entityType: "category_month",
          data: { month: period, changes },
        });
      });
      return reply.code(204).send();
    },
  );
  app.put<Params>(
    `${path}/assignments`,
    { preHandler: guards.requireBudgetRole("editor") },
    async (request, reply) => {
      const { budgetId, month } = request.params;
      const period = monthSchema.parse(month);
      const { changes } = bulkAssignmentsSchema.parse(request.body);
      await db.transaction(async (tx) => {
        const previous = await lockAssignments(tx, budgetId, period, changes);
        await writeAssignments(tx, period, changes);
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "assignment.bulk",
          entityType: "category_month",
          data: {
            month: period,
            changes: changes.map(({ categoryId, assigned }) => ({
              categoryId,
              from: previous.get(categoryId)?.assigned ?? 0,
              to: assigned,
            })),
          },
        });
      });
      return reply.code(204).send();
    },
  );
}
