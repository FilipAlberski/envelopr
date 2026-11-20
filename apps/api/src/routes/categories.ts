import {
  type CategoryGroupDto,
  type CategorySystemKind,
  createCategoryGroupSchema,
  createCategorySchema,
  deleteCategorySchema,
  type MonthActivityDto,
  monthRange,
  monthSchema,
  reorderCategorySchema,
  updateCategoryGroupSchema,
  updateCategorySchema,
} from "@envelopr/shared";
import { and, asc, count, eq, gte, isNull, lt, max, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import type { DbOrTx } from "../db/index.ts";
import {
  accounts,
  categories,
  categoryGroups,
  schedules,
  subtransactions,
  transactions,
} from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";

import { categoryActivity } from "../services/category-activity.ts";

type BudgetParams = { Params: { budgetId: string } };
type GroupParams = { Params: { budgetId: string; groupId: string } };
type CategoryParams = { Params: { budgetId: string; categoryId: string } };
type MonthParams = { Params: { budgetId: string; month: string } };

export async function listCategoryGroups(
  db: DbOrTx,
  budgetId: string,
): Promise<CategoryGroupDto[]> {
  const [groups, cats] = await Promise.all([
    db
      .select()
      .from(categoryGroups)
      .where(eq(categoryGroups.budgetId, budgetId))
      .orderBy(asc(categoryGroups.sortOrder), asc(categoryGroups.createdAt)),
    db
      .select()
      .from(categories)
      .where(eq(categories.budgetId, budgetId))
      .orderBy(asc(categories.sortOrder), asc(categories.createdAt)),
  ]);
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    hidden: g.hidden,
    sortOrder: g.sortOrder,
    isSystem: g.isSystem,
    categories: cats
      .filter((c) => c.groupId === g.id)
      .map((c) => ({
        id: c.id,
        groupId: c.groupId,
        name: c.name,
        hidden: c.hidden,
        sortOrder: c.sortOrder,
        note: c.note,
        systemKind: c.systemKind as CategorySystemKind | null,
        paymentAccountId: c.paymentAccountId,
        monthlyGoal: c.monthlyGoal,
      })),
  }));
}

export async function categoryRoutes(app: FastifyInstance, deps: AppDeps & { guards: Guards }) {
  const { db, guards } = deps;
  const viewer = guards.requireBudgetRole("viewer");
  const editor = guards.requireBudgetRole("editor");
  const base = "/api/budgets/:budgetId";

  async function loadGroup(budgetId: string, groupId: string) {
    const [group] = await db
      .select()
      .from(categoryGroups)
      .where(and(eq(categoryGroups.id, groupId), eq(categoryGroups.budgetId, budgetId)));
    if (!group) throw notFound("Nie znaleziono grupy kategorii");
    return group;
  }

  async function loadCategory(budgetId: string, categoryId: string) {
    const [category] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, categoryId), eq(categories.budgetId, budgetId)));
    if (!category) throw notFound("Nie znaleziono kategorii");
    return category;
  }

  app.get<BudgetParams>(`${base}/categories`, { preHandler: viewer }, (request) =>
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    listCategoryGroups(db, request.budget!.id),
  );

  // --- Groups ---------------------------------------------------------------

  app.post<BudgetParams>(
    `${base}/category-groups`,
    { preHandler: editor },
    async (request, reply) => {
      const input = createCategoryGroupSchema.parse(request.body);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      await db.transaction(async (tx) => {
        const [last] = await tx
          .select({ value: max(categoryGroups.sortOrder) })
          .from(categoryGroups)
          .where(eq(categoryGroups.budgetId, budgetId));
        const [group] = await tx
          .insert(categoryGroups)
          .values({ budgetId, name: input.name, sortOrder: (last?.value ?? 0) + 1 })
          .returning({ id: categoryGroups.id });
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "category_group.create",
          entityType: "category_group",
          entityId: group?.id,
          data: input,
        });
      });
      reply.status(201);
      return listCategoryGroups(db, budgetId);
    },
  );

  app.patch<GroupParams>(
    `${base}/category-groups/:groupId`,
    { preHandler: editor },
    async (request) => {
      const input = updateCategoryGroupSchema.parse(request.body);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const group = await loadGroup(budgetId, request.params.groupId);
      if (group.isSystem) throw badRequest("Tej grupy nie można zmieniać", "system_group");
      await db.transaction(async (tx) => {
        await tx.update(categoryGroups).set(input).where(eq(categoryGroups.id, group.id));
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "category_group.update",
          entityType: "category_group",
          entityId: group.id,
          data: input,
        });
      });
      return listCategoryGroups(db, budgetId);
    },
  );

  app.delete<GroupParams>(
    `${base}/category-groups/:groupId`,
    { preHandler: editor },
    async (request) => {
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const group = await loadGroup(budgetId, request.params.groupId);
      if (group.isSystem) throw badRequest("Tej grupy nie można usunąć", "system_group");
      const [used] = await db
        .select({ n: count() })
        .from(categories)
        .where(eq(categories.groupId, group.id));
      if ((used?.n ?? 0) > 0) {
        throw conflict("Najpierw usuń albo przenieś kategorie z tej grupy", "group_not_empty");
      }
      await db.transaction(async (tx) => {
        await tx.delete(categoryGroups).where(eq(categoryGroups.id, group.id));
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "category_group.delete",
          entityType: "category_group",
          entityId: group.id,
          data: { name: group.name },
        });
      });
      return listCategoryGroups(db, budgetId);
    },
  );

  // --- Categories -----------------------------------------------------------

  app.post<BudgetParams>(`${base}/categories`, { preHandler: editor }, async (request, reply) => {
    const input = createCategorySchema.parse(request.body);
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const budgetId = request.budget!.id;
    const group = await loadGroup(budgetId, input.groupId);
    if (group.isSystem) throw badRequest("Do tej grupy nie można dodawać kategorii");
    await db.transaction(async (tx) => {
      const [last] = await tx
        .select({ value: max(categories.sortOrder) })
        .from(categories)
        .where(eq(categories.groupId, group.id));
      const [category] = await tx
        .insert(categories)
        .values({
          budgetId,
          groupId: group.id,
          name: input.name,
          sortOrder: (last?.value ?? -1) + 1,
        })
        .returning({ id: categories.id });
      await audit(tx, {
        budgetId,
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        userId: request.user!.id,
        action: "category.create",
        entityType: "category",
        entityId: category?.id,
        data: input,
      });
    });
    reply.status(201);
    return listCategoryGroups(db, budgetId);
  });

  app.post<BudgetParams>(`${base}/categories/reorder`, { preHandler: editor }, async (request) => {
    const input = reorderCategorySchema.parse(request.body);
    const { budgetId } = request.params;
    await db.transaction(async (tx) => {
      // Serialize reorders for this budget, including moves between groups.
      await tx
        .select({ id: categoryGroups.id })
        .from(categoryGroups)
        .where(eq(categoryGroups.budgetId, budgetId))
        .orderBy(categoryGroups.id)
        .for("update");
      const rows = await tx
        .select()
        .from(categories)
        .where(eq(categories.budgetId, budgetId))
        .orderBy(asc(categories.sortOrder), asc(categories.createdAt), asc(categories.id))
        .for("update");
      const moving = rows.find(({ id }) => id === input.categoryId);
      const [targetGroup] = await tx
        .select()
        .from(categoryGroups)
        .where(and(eq(categoryGroups.budgetId, budgetId), eq(categoryGroups.id, input.groupId)));
      if (!moving || !targetGroup) throw notFound("Nie znaleziono kategorii albo grupy");
      if (moving.systemKind || moving.paymentAccountId || targetGroup.isSystem) {
        throw badRequest("Nie można przenosić kategorii systemowych");
      }
      if (input.beforeId === moving.id) return;
      const destination = rows.filter(
        (row) => row.groupId === input.groupId && row.id !== moving.id,
      );
      const index =
        input.beforeId === null
          ? destination.length
          : destination.findIndex(({ id }) => id === input.beforeId);
      if (index < 0)
        throw conflict("Układ kategorii zmienił się w międzyczasie", "category_order_conflict");
      destination.splice(index, 0, moving);
      const groups = [[input.groupId, destination]] as const;
      const source = rows.filter((row) => row.groupId === moving.groupId && row.id !== moving.id);
      const updates =
        moving.groupId === input.groupId ? groups : [...groups, [moving.groupId, source] as const];
      for (const [groupId, ordered] of updates) {
        for (const [sortOrder, row] of ordered.entries()) {
          if (row.groupId === groupId && row.sortOrder === sortOrder) continue;
          await tx
            .update(categories)
            .set({ groupId, sortOrder })
            .where(and(eq(categories.budgetId, budgetId), eq(categories.id, row.id)));
        }
      }
      await audit(tx, {
        budgetId,
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        userId: request.user!.id,
        action: "category.reorder",
        entityType: "category",
        entityId: moving.id,
        data: input,
      });
    });
    return listCategoryGroups(db, budgetId);
  });

  app.patch<CategoryParams>(
    `${base}/categories/:categoryId`,
    { preHandler: editor },
    async (request) => {
      const input = updateCategorySchema.parse(request.body);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const category = await loadCategory(budgetId, request.params.categoryId);
      if (category.systemKind || category.paymentAccountId)
        throw badRequest("Tej kategorii nie można zmieniać");
      if (input.groupId) {
        const target = await loadGroup(budgetId, input.groupId);
        if (target.isSystem) throw badRequest("Do tej grupy nie można przenosić kategorii");
      }
      await db.transaction(async (tx) => {
        await tx.update(categories).set(input).where(eq(categories.id, category.id));
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "category.update",
          entityType: "category",
          entityId: category.id,
          data: input,
        });
      });
      return listCategoryGroups(db, budgetId);
    },
  );

  app.delete<CategoryParams>(
    `${base}/categories/:categoryId`,
    { preHandler: editor },
    async (request) => {
      const input = deleteCategorySchema.parse(request.body ?? {});
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const category = await loadCategory(budgetId, request.params.categoryId);
      if (category.systemKind || category.paymentAccountId)
        throw badRequest("Tej kategorii nie można usunąć");
      const reassignTo = input.reassignTo ?? null;
      if (reassignTo) {
        if (reassignTo === category.id) throw badRequest("Wybierz inną kategorię");
        const target = await loadCategory(budgetId, reassignTo);
        if (target.paymentAccountId) throw badRequest("Wybierz kategorię wydatków lub wpływów");
      }
      await db.transaction(async (tx) => {
        if (reassignTo) {
          await tx
            .update(transactions)
            .set({ categoryId: reassignTo })
            .where(eq(transactions.categoryId, category.id));
          await tx
            .update(subtransactions)
            .set({ categoryId: reassignTo })
            .where(eq(subtransactions.categoryId, category.id));
          await tx
            .update(schedules)
            .set({ categoryId: reassignTo })
            .where(and(eq(schedules.budgetId, budgetId), eq(schedules.categoryId, category.id)));
        }
        await tx.delete(categories).where(eq(categories.id, category.id));
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "category.delete",
          entityType: "category",
          entityId: category.id,
          data: { name: category.name, reassignTo },
        });
      });
      return listCategoryGroups(db, budgetId);
    },
  );

  // --- Month activity -------------------------------------------------------

  app.get<MonthParams>(
    `${base}/months/:month/activity`,
    { preHandler: viewer },
    async (request): Promise<MonthActivityDto> => {
      const month = monthSchema.parse(request.params.month);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const { start, end } = monthRange(month);
      const inMonth = and(
        eq(transactions.budgetId, budgetId),
        eq(accounts.onBudget, true),
        gte(transactions.date, start),
        lt(transactions.date, end),
      );
      const [[direct, split], uncategorized] = await Promise.all([
        categoryActivity(db, inMonth),
        db
          .select({ n: count() })
          .from(transactions)
          .innerJoin(accounts, eq(accounts.id, transactions.accountId))
          .where(
            and(
              inMonth,
              isNull(transactions.categoryId),
              // On-budget transfers legitimately have no category; split parents neither.
              sql`not exists (
                select 1 from ${accounts} t_acc
                where t_acc.id = ${transactions.transferAccountId} and t_acc.on_budget
              )`,
              sql`not exists (
                select 1 from ${subtransactions} s where s.transaction_id = ${transactions.id}
              )`,
            ),
          ),
      ]);

      const activity: Record<string, number> = {};
      for (const row of [...direct, ...split]) {
        if (!row.categoryId) continue;
        activity[row.categoryId] = (activity[row.categoryId] ?? 0) + row.amount;
      }
      return { month, activity, uncategorizedCount: uncategorized[0]?.n ?? 0 };
    },
  );
}
