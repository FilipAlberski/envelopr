import {
  type ArchivedCategoryDto,
  archiveCategorySchema,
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
import { and, asc, count, eq, gt, gte, isNotNull, isNull, lt, max, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import type { DbOrTx } from "../db/index.ts";
import {
  accounts,
  categories,
  categoryGroups,
  categoryMonths,
  schedules,
  subtransactions,
  transactions,
} from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";

import { categoryActivity } from "../services/category-activity.ts";
import { loadMonth, writeAssignments } from "./budget-months.ts";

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
        goalTarget: c.goalTarget,
        goalMonth: c.goalMonth,
        archivedAt: c.archivedAt?.toISOString() ?? null,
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
      // One kind of goal at a time: setting one clears the other.
      const set = { ...input };
      if (input.monthlyGoal) Object.assign(set, { goalTarget: null, goalMonth: null });
      if (input.goalTarget) set.monthlyGoal = null;
      await db.transaction(async (tx) => {
        await tx.update(categories).set(set).where(eq(categories.id, category.id));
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

  // --- Archive (finished events) ----------------------------------------------

  app.post<CategoryParams>(
    `${base}/categories/:categoryId/archive`,
    { preHandler: editor },
    async (request) => {
      const input = archiveCategorySchema.parse(request.body ?? {});
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const category = await loadCategory(budgetId, request.params.categoryId);
      if (category.systemKind || category.paymentAccountId)
        throw badRequest("Tej kategorii nie można archiwizować");
      if (category.archivedAt) throw badRequest("Kategoria jest już w archiwum");
      const moveTo = input.moveTo ?? null;
      if (moveTo) {
        if (moveTo === category.id) throw badRequest("Wybierz inną kategorię");
        const target = await loadCategory(budgetId, moveTo);
        if (target.systemKind || target.paymentAccountId || target.archivedAt)
          throw badRequest("Wybierz zwykłą kategorię");
      }
      await db.transaction(async (tx) => {
        await tx
          .select({ id: categories.id })
          .from(categories)
          .where(eq(categories.budgetId, budgetId))
          .orderBy(categories.id)
          .for("update");
        // Money planned for later months goes back to Ready to Assign.
        const future = await tx
          .select({ month: categoryMonths.month })
          .from(categoryMonths)
          .where(
            and(
              eq(categoryMonths.categoryId, category.id),
              gt(categoryMonths.month, input.month),
              ne(categoryMonths.assigned, 0),
            ),
          );
        for (const row of future) {
          await writeAssignments(tx, row.month, [
            { categoryId: category.id, assigned: 0, version: null },
          ]);
        }
        const month = await loadMonth(tx, budgetId, input.month);
        const own = month.categories[category.id];
        const left = own?.available ?? 0;
        if (left < 0) {
          throw conflict(
            "Kategoria ma przekroczenie. Najpierw je pokryj, potem zarchiwizuj.",
            "overspent",
          );
        }
        if (left > 0) {
          const changes = [{ categoryId: category.id, assigned: (own?.assigned ?? 0) - left }];
          if (moveTo) {
            changes.push({
              categoryId: moveTo,
              assigned: (month.categories[moveTo]?.assigned ?? 0) + left,
            });
          }
          await writeAssignments(
            tx,
            input.month,
            changes.map((change) => ({ ...change, version: null })),
          );
        }
        await tx
          .update(categories)
          .set({ archivedAt: new Date(), hidden: true })
          .where(eq(categories.id, category.id));
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "category.archive",
          entityType: "category",
          entityId: category.id,
          data: { name: category.name, month: input.month, released: left, moveTo },
        });
      });
      return listCategoryGroups(db, budgetId);
    },
  );

  app.post<CategoryParams>(
    `${base}/categories/:categoryId/unarchive`,
    { preHandler: editor },
    async (request) => {
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const category = await loadCategory(budgetId, request.params.categoryId);
      if (!category.archivedAt) throw badRequest("Kategoria nie jest w archiwum");
      await db.transaction(async (tx) => {
        await tx
          .update(categories)
          .set({ archivedAt: null, hidden: false })
          .where(eq(categories.id, category.id));
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "category.unarchive",
          entityType: "category",
          entityId: category.id,
          data: { name: category.name },
        });
      });
      return listCategoryGroups(db, budgetId);
    },
  );

  app.get<BudgetParams>(
    `${base}/categories/archived`,
    { preHandler: viewer },
    async (request): Promise<ArchivedCategoryDto[]> => {
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const rows = await db
        .select({
          id: categories.id,
          name: categories.name,
          groupName: categoryGroups.name,
          archivedAt: categories.archivedAt,
          assigned: sql<string>`coalesce((
            select sum(m.assigned) from ${categoryMonths} m where m.category_id = ${categories.id}
          ), 0)`,
          spent: sql<string>`coalesce((
            select -sum(a.amount) from (
              select t.amount from ${transactions} t where t.category_id = ${categories.id}
              union all
              select s.amount from ${subtransactions} s where s.category_id = ${categories.id}
            ) a
          ), 0)`,
          transactionCount: sql<string>`(
            select count(*) from (
              select t.id from ${transactions} t where t.category_id = ${categories.id}
              union all
              select s.id from ${subtransactions} s where s.category_id = ${categories.id}
            ) a
          )`,
          firstDate: sql<string | null>`(
            select min(d) from (
              select t.date d from ${transactions} t where t.category_id = ${categories.id}
              union all
              select t.date from ${subtransactions} s
                join ${transactions} t on t.id = s.transaction_id
                where s.category_id = ${categories.id}
            ) a
          )`,
          lastDate: sql<string | null>`(
            select max(d) from (
              select t.date d from ${transactions} t where t.category_id = ${categories.id}
              union all
              select t.date from ${subtransactions} s
                join ${transactions} t on t.id = s.transaction_id
                where s.category_id = ${categories.id}
            ) a
          )`,
        })
        .from(categories)
        .innerJoin(categoryGroups, eq(categoryGroups.id, categories.groupId))
        .where(and(eq(categories.budgetId, budgetId), isNotNull(categories.archivedAt)))
        .orderBy(sql`${categories.archivedAt} desc`);
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        groupName: row.groupName,
        // biome-ignore lint/style/noNonNullAssertion: filtered by the query
        archivedAt: row.archivedAt!.toISOString(),
        assigned: Number(row.assigned),
        spent: Number(row.spent),
        transactionCount: Number(row.transactionCount),
        firstDate: row.firstDate ? String(row.firstDate).slice(0, 10) : null,
        lastDate: row.lastDate ? String(row.lastDate).slice(0, 10) : null,
      }));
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
