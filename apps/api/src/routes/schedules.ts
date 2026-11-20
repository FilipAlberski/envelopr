import {
  occurrenceOnOrAfter,
  type ScheduleDto,
  type ScheduleInput,
  scheduleSchema,
  todayIso,
} from "@envelopr/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import type { DbOrTx } from "../db/index.ts";
import { accounts, categories, schedules } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, notFound } from "../lib/errors.ts";

type Params = { Params: { budgetId: string } };
type ScheduleParams = { Params: { budgetId: string; scheduleId: string } };

async function validateReferences(
  tx: DbOrTx,
  budgetId: string,
  input: ScheduleInput,
  existingAccount?: string,
) {
  const [account] = await tx
    .select({ closed: accounts.closed, onBudget: accounts.onBudget })
    .from(accounts)
    .where(and(eq(accounts.budgetId, budgetId), eq(accounts.id, input.accountId)));
  if (!account) throw notFound("Nie znaleziono konta");
  if (account.closed && existingAccount !== input.accountId)
    throw badRequest("To konto jest zamknięte");
  if (!input.categoryId) return;
  if (!account.onBudget) throw badRequest("Konta śledzone nie mają kategorii");
  const [category] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.budgetId, budgetId),
        eq(categories.id, input.categoryId),
        isNull(categories.paymentAccountId),
      ),
    );
  if (!category) throw notFound("Nie znaleziono kategorii");
}

function scheduleDto(row: typeof schedules.$inferSelect): ScheduleDto {
  const {
    id,
    accountId,
    categoryId,
    amount,
    payeeName,
    memo,
    startDate,
    nextDate,
    interval,
    enabled,
  } = row;
  return {
    id,
    accountId,
    categoryId,
    amount,
    payeeName,
    memo,
    startDate,
    nextDate,
    interval,
    enabled,
  };
}

export async function scheduleRoutes(
  app: FastifyInstance,
  { db, guards, today = todayIso }: AppDeps & { guards: Guards },
) {
  const base = "/api/budgets/:budgetId/schedules";
  const editor = { preHandler: guards.requireBudgetRole("editor") };

  app.get<Params>(base, { preHandler: guards.requireBudgetRole("viewer") }, async ({ params }) => {
    const rows = await db
      .select()
      .from(schedules)
      .where(eq(schedules.budgetId, params.budgetId))
      .orderBy(asc(schedules.nextDate), asc(schedules.id));
    return rows.map(scheduleDto);
  });

  app.post<Params>(base, editor, async (request, reply) => {
    const { budgetId } = request.params;
    const input = scheduleSchema.parse(request.body);
    const row = await db.transaction(async (tx) => {
      await validateReferences(tx, budgetId, input);
      const [created] = await tx
        .insert(schedules)
        .values({ ...input, budgetId, nextDate: input.startDate })
        .returning();
      if (!created) throw new Error("Schedule insert returned no row");
      await audit(tx, {
        budgetId,
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        userId: request.user!.id,
        action: "schedule.create",
        entityType: "schedule",
        entityId: created.id,
        data: input,
      });
      return created;
    });
    return reply.code(201).send(scheduleDto(row));
  });

  app.put<ScheduleParams>(`${base}/:scheduleId`, editor, async (request) => {
    const { budgetId, scheduleId } = request.params;
    const input = scheduleSchema.parse(request.body);
    const scope = and(eq(schedules.budgetId, budgetId), eq(schedules.id, scheduleId));
    return db.transaction(async (tx) => {
      const [current] = await tx.select().from(schedules).where(scope).for("update");
      if (!current) throw notFound("Nie znaleziono harmonogramu");
      await validateReferences(tx, budgetId, input, current.accountId);
      const sameStart = input.startDate === current.startDate;
      let nextDate = sameStart ? current.nextDate : input.startDate;
      if (sameStart && !current.enabled && input.enabled) {
        // Resuming a paused schedule skips the occurrences missed during the pause.
        nextDate = occurrenceOnOrAfter(nextDate, input.startDate, input.interval, today());
      }
      const [updated] = await tx
        .update(schedules)
        .set({
          ...input,
          payeeName: input.payeeName ?? null,
          categoryId: input.categoryId ?? null,
          memo: input.memo ?? null,
          nextDate: nextDate || current.nextDate,
          enabled: input.enabled && Boolean(nextDate),
        })
        .where(scope)
        .returning();
      if (!updated) throw notFound("Nie znaleziono harmonogramu");
      await audit(tx, {
        budgetId,
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        userId: request.user!.id,
        action: "schedule.update",
        entityType: "schedule",
        entityId: scheduleId,
        data: input,
      });
      return scheduleDto(updated);
    });
  });

  app.delete<ScheduleParams>(`${base}/:scheduleId`, editor, async (request, reply) => {
    const { budgetId, scheduleId } = request.params;
    await db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(schedules)
        .where(and(eq(schedules.budgetId, budgetId), eq(schedules.id, scheduleId)))
        .returning({ id: schedules.id });
      if (!deleted) throw notFound("Nie znaleziono harmonogramu");
      await audit(tx, {
        budgetId,
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        userId: request.user!.id,
        action: "schedule.delete",
        entityType: "schedule",
        entityId: scheduleId,
      });
    });
    return reply.code(204).send();
  });
}
