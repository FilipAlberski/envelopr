import type { AssistantBudgetPlan, AssistantUndo } from "@envelopr/shared";
import { and, count, eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "../../db/index.ts";
import {
  categories,
  categoryGroups,
  schedules,
  subtransactions,
  transactions,
} from "../../db/schema.ts";
import { audit } from "../../lib/audit.ts";
import { badRequest, conflict, notFound } from "../../lib/errors.ts";
import { lockAssignments, writeAssignments } from "../../routes/budget-months.ts";
import { archiveCategory } from "../archive.ts";

/**
 * Applying and undoing a budget plan proposed by the assistant. The same rules as the
 * category and assignment routes: system groups and categories can't be touched, everything
 * is scoped to the budget, and every change is audited (with `via: "assistant"`).
 */

type Month = AssistantUndo["assignments"][number]["month"];

const VIA = { via: "assistant" } as const;

async function lockStructure(tx: DbOrTx, budgetId: string) {
  // Same lock order as the reorder route: groups, then categories.
  const groups = await tx
    .select()
    .from(categoryGroups)
    .where(eq(categoryGroups.budgetId, budgetId))
    .orderBy(categoryGroups.id)
    .for("update");
  const cats = await tx
    .select()
    .from(categories)
    .where(eq(categories.budgetId, budgetId))
    .orderBy(categories.id)
    .for("update");
  const nextOrder = new Map<string, number>();
  for (const cat of cats) {
    nextOrder.set(cat.groupId, Math.max(nextOrder.get(cat.groupId) ?? 0, cat.sortOrder + 1));
  }
  return {
    groups: new Map(groups.map((g) => [g.id, g])),
    categories: new Map(cats.map((c) => [c.id, c])),
    maxGroupOrder: Math.max(0, ...groups.map((g) => g.sortOrder)),
    /** The next free position at the end of a group. */
    takeOrder(groupId: string) {
      const order = nextOrder.get(groupId) ?? 0;
      nextOrder.set(groupId, order + 1);
      return order;
    },
  };
}

/** Drops keys left undefined; null stays (it clears a value). */
function defined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

const isLocked = (cat: { systemKind: string | null; paymentAccountId: string | null }) =>
  Boolean(cat.systemKind || cat.paymentAccountId);

export async function applyBudgetPlan(
  tx: DbOrTx,
  budgetId: string,
  userId: string,
  plan: AssistantBudgetPlan,
): Promise<AssistantUndo> {
  const state = await lockStructure(tx, budgetId);
  const undo: AssistantUndo = {
    assignments: [],
    categories: [],
    groups: [],
    deleteCategoryIds: [],
    deleteGroupIds: [],
  };
  const log = (action: string, entityType: string, entityId: string, data: object) =>
    audit(tx, { budgetId, userId, action, entityType, entityId, data: { ...data, ...VIA } });

  const groupRefs = new Map<string, string>();
  let groupOrder = state.maxGroupOrder;
  for (const group of plan.newGroups) {
    groupOrder += 1;
    const [row] = await tx
      .insert(categoryGroups)
      .values({ budgetId, name: group.name, sortOrder: groupOrder })
      .returning({ id: categoryGroups.id });
    if (!row) throw new Error("Group insert returned nothing");
    groupRefs.set(group.ref, row.id);
    undo.deleteGroupIds.push(row.id);
    await log("category_group.create", "category_group", row.id, { name: group.name });
  }

  /** A group that may hold user categories: an existing one or one created above. */
  function targetGroup(groupId: string | undefined, groupRef: string | undefined) {
    if (groupRef) {
      const id = groupRefs.get(groupRef);
      if (!id) throw badRequest("Nieznana nowa grupa");
      return id;
    }
    const group = groupId ? state.groups.get(groupId) : undefined;
    if (!group) throw notFound("Nie znaleziono grupy kategorii");
    if (group.isSystem) throw badRequest("Do tej grupy nie można dodawać kategorii");
    return group.id;
  }

  const categoryRefs = new Map<string, string>();
  for (const category of plan.newCategories) {
    const groupId = targetGroup(category.groupId, category.groupRef);
    const [row] = await tx
      .insert(categories)
      .values({
        budgetId,
        groupId,
        name: category.name,
        sortOrder: state.takeOrder(groupId),
        monthlyGoal: category.monthlyGoal ?? null,
        goalTarget: category.goalTarget ?? null,
        goalMonth: category.goalMonth ?? null,
      })
      .returning({ id: categories.id });
    if (!row) throw new Error("Category insert returned nothing");
    categoryRefs.set(category.ref, row.id);
    undo.deleteCategoryIds.push(row.id);
    await log("category.create", "category", row.id, {
      groupId,
      name: category.name,
      monthlyGoal: category.monthlyGoal ?? null,
      goalTarget: category.goalTarget ?? null,
      goalMonth: category.goalMonth ?? null,
    });
  }

  for (const change of plan.groupChanges) {
    const group = state.groups.get(change.groupId);
    if (!group) throw notFound("Nie znaleziono grupy kategorii");
    if (group.isSystem) throw badRequest("Tej grupy nie można zmieniać", "system_group");
    undo.groups.push({ groupId: group.id, name: group.name, hidden: group.hidden });
    const set = defined({ name: change.name, hidden: change.hidden });
    if (Object.keys(set).length === 0) continue;
    await tx.update(categoryGroups).set(set).where(eq(categoryGroups.id, group.id));
    await log("category_group.update", "category_group", group.id, set);
  }

  const archives: { categoryId: string; name: string; month: string; moveTo: string | null }[] = [];
  for (const change of plan.categoryChanges) {
    const category = state.categories.get(change.categoryId);
    if (!category) throw notFound("Nie znaleziono kategorii");
    if (isLocked(category)) throw badRequest("Tej kategorii nie można zmieniać");
    undo.categories.push({
      categoryId: category.id,
      name: category.name,
      groupId: category.groupId,
      hidden: category.hidden,
      sortOrder: category.sortOrder,
      monthlyGoal: category.monthlyGoal,
      goalTarget: category.goalTarget,
      goalMonth: category.goalMonth as Month | null,
      archivedAt: category.archivedAt?.toISOString() ?? null,
    });
    const set: Partial<typeof categories.$inferInsert> = defined({
      name: change.name,
      hidden: change.hidden,
      monthlyGoal: change.monthlyGoal,
      goalTarget: change.goalTarget,
      goalMonth: change.goalMonth,
    });
    // One kind of goal at a time.
    if (change.monthlyGoal) Object.assign(set, { goalTarget: null, goalMonth: null });
    if (change.goalTarget) set.monthlyGoal = null;
    if (change.restore) {
      if (!category.archivedAt) throw badRequest("Kategoria nie jest w archiwum");
      Object.assign(set, { archivedAt: null, hidden: false });
    }
    if (change.archive) {
      if (category.archivedAt) throw badRequest("Kategoria jest już w archiwum");
      const { moveTo } = change.archive;
      if (moveTo) {
        const target = state.categories.get(moveTo);
        const archivedToo = plan.categoryChanges.some((c) => c.categoryId === moveTo && c.archive);
        if (!target || isLocked(target) || target.archivedAt || archivedToo) {
          throw badRequest("Resztę można przenieść tylko do zwykłej kategorii");
        }
      }
      // After the assignments below, so the leftover is what the plan leaves behind.
      archives.push({ categoryId: category.id, name: category.name, ...change.archive });
    }
    if (change.groupId || change.groupRef) {
      const groupId = targetGroup(change.groupId, change.groupRef);
      if (groupId !== category.groupId) {
        set.groupId = groupId;
        set.sortOrder = state.takeOrder(groupId);
      }
    }
    if (Object.keys(set).length === 0) continue;
    await tx.update(categories).set(set).where(eq(categories.id, category.id));
    await log("category.update", "category", category.id, set);
  }

  const months = new Map<
    Month,
    { categoryId: string; assigned: number; version: string | null }[]
  >();
  for (const row of plan.assignments) {
    const categoryId = row.categoryRef ? categoryRefs.get(row.categoryRef) : row.categoryId;
    if (!categoryId) throw badRequest("Nieznana nowa kategoria");
    const list = months.get(row.month) ?? [];
    // A category created by this plan has no assignments yet.
    list.push({
      categoryId,
      assigned: row.assigned,
      version: row.categoryRef ? null : row.version,
    });
    months.set(row.month, list);
  }
  for (const [month, changes] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    const previous = await lockAssignments(tx, budgetId, month, changes);
    await writeAssignments(tx, month, changes);
    for (const { categoryId } of changes) {
      undo.assignments.push({
        month,
        categoryId,
        assigned: previous.get(categoryId)?.assigned ?? 0,
      });
    }
    await audit(tx, {
      budgetId,
      userId,
      action: "assignment.bulk",
      entityType: "category_month",
      data: {
        month,
        ...VIA,
        changes: changes.map(({ categoryId, assigned }) => ({
          categoryId,
          from: previous.get(categoryId)?.assigned ?? 0,
          to: assigned,
        })),
      },
    });
  }
  const undone = new Set(undo.assignments.map((row) => `${row.categoryId}:${row.month}`));
  for (const archive of archives) {
    const { released, previous } = await archiveCategory(
      tx,
      budgetId,
      archive.categoryId,
      archive.month,
      archive.moveTo,
    );
    for (const row of previous) {
      // The first value seen is the one from before the plan.
      const key = `${row.categoryId}:${row.month}`;
      if (undone.has(key)) continue;
      undone.add(key);
      undo.assignments.push({ ...row, month: row.month as Month });
    }
    await log("category.archive", "category", archive.categoryId, {
      name: archive.name,
      month: archive.month,
      released,
      moveTo: archive.moveTo,
    });
  }
  return undo;
}

async function inUse(tx: DbOrTx, categoryId: string) {
  const [[a], [b], [c]] = await Promise.all([
    tx.select({ n: count() }).from(transactions).where(eq(transactions.categoryId, categoryId)),
    tx
      .select({ n: count() })
      .from(subtransactions)
      .where(eq(subtransactions.categoryId, categoryId)),
    tx.select({ n: count() }).from(schedules).where(eq(schedules.categoryId, categoryId)),
  ]);
  return (a?.n ?? 0) + (b?.n ?? 0) + (c?.n ?? 0) > 0;
}

export async function undoBudgetPlan(
  tx: DbOrTx,
  budgetId: string,
  userId: string,
  undo: AssistantUndo,
) {
  const state = await lockStructure(tx, budgetId);
  const deleting = new Set(undo.deleteCategoryIds);
  const userCategory = (id: string) => {
    const category = state.categories.get(id);
    if (!category || isLocked(category)) throw notFound("Nie znaleziono kategorii");
    return category;
  };
  const userGroup = (id: string) => {
    const group = state.groups.get(id);
    if (!group || group.isSystem) throw notFound("Nie znaleziono grupy kategorii");
    return group;
  };

  for (const row of undo.categories) {
    userCategory(row.categoryId);
    userGroup(row.groupId);
    const { categoryId, archivedAt, ...rest } = row;
    // Undo data from before goals by date and the archive lack these fields: leave them.
    const set: Partial<typeof categories.$inferInsert> = defined(rest);
    if (archivedAt !== undefined) set.archivedAt = archivedAt ? new Date(archivedAt) : null;
    await tx.update(categories).set(set).where(eq(categories.id, categoryId));
  }
  for (const row of undo.groups) {
    userGroup(row.groupId);
    await tx
      .update(categoryGroups)
      .set({ name: row.name, hidden: row.hidden })
      .where(eq(categoryGroups.id, row.groupId));
  }

  const months = new Map<Month, { categoryId: string; assigned: number; version: null }[]>();
  for (const row of undo.assignments) {
    // Assignments of categories removed below go away with them.
    if (deleting.has(row.categoryId)) continue;
    userCategory(row.categoryId);
    const list = months.get(row.month) ?? [];
    list.push({ categoryId: row.categoryId, assigned: row.assigned, version: null });
    months.set(row.month, list);
  }
  for (const [month, changes] of months) await writeAssignments(tx, month, changes);

  for (const id of deleting) {
    userCategory(id);
    if (await inUse(tx, id)) {
      throw conflict(
        "Nowa kategoria ma już transakcje — usuń ją ręcznie w ustawieniach.",
        "undo_conflict",
      );
    }
  }
  if (deleting.size > 0) {
    await tx
      .delete(categories)
      .where(and(eq(categories.budgetId, budgetId), inArray(categories.id, [...deleting])));
  }
  for (const id of undo.deleteGroupIds) {
    userGroup(id);
    const [left] = await tx
      .select({ n: count() })
      .from(categories)
      .where(eq(categories.groupId, id));
    if ((left?.n ?? 0) > 0) {
      throw conflict(
        "Do nowej grupy dodano już kategorie — usuń ją ręcznie w ustawieniach.",
        "undo_conflict",
      );
    }
    await tx.delete(categoryGroups).where(eq(categoryGroups.id, id));
  }

  await audit(tx, {
    budgetId,
    userId,
    action: "assistant.undo",
    entityType: "budget",
    entityId: budgetId,
    data: {
      categories: undo.categories.length,
      groups: undo.groups.length,
      assignments: undo.assignments.length,
      deletedCategories: undo.deleteCategoryIds.length,
      deletedGroups: undo.deleteGroupIds.length,
    },
  });
}
