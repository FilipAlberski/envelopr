import { and, eq, gt, ne } from "drizzle-orm";
import type { DbOrTx } from "../db/index.ts";
import { categories, categoryMonths } from "../db/schema.ts";
import { conflict } from "../lib/errors.ts";
import { loadMonth, writeAssignments } from "../routes/budget-months.ts";

export interface ArchiveResult {
  /** Money left in the category in `month`, now in Ready to Assign or in `moveTo`. */
  released: number;
  /** Assignments as they were before, for undo. */
  previous: { month: string; categoryId: string; assigned: number }[];
}

/**
 * Finishes a category (an event): assignments in later months go back to Ready to Assign,
 * what is left in `month` goes to Ready to Assign or to `moveTo`, and the category is
 * archived (hidden from the budget and pickers, kept for reports). The caller locks the
 * categories and checks that both categories may be used.
 */
export async function archiveCategory(
  tx: DbOrTx,
  budgetId: string,
  categoryId: string,
  month: string,
  moveTo: string | null,
): Promise<ArchiveResult> {
  const previous: ArchiveResult["previous"] = [];
  const future = await tx
    .select({ month: categoryMonths.month, assigned: categoryMonths.assigned })
    .from(categoryMonths)
    .where(
      and(
        eq(categoryMonths.categoryId, categoryId),
        gt(categoryMonths.month, month),
        ne(categoryMonths.assigned, 0),
      ),
    );
  for (const row of future) {
    previous.push({ month: row.month, categoryId, assigned: row.assigned });
    await writeAssignments(tx, row.month, [{ categoryId, assigned: 0, version: null }]);
  }
  const current = await loadMonth(tx, budgetId, month);
  const own = current.categories[categoryId];
  const left = own?.available ?? 0;
  if (left < 0) {
    throw conflict(
      "Kategoria ma przekroczenie. Najpierw je pokryj, potem zarchiwizuj.",
      "overspent",
    );
  }
  if (left > 0) {
    const changes = [{ categoryId, assigned: (own?.assigned ?? 0) - left, version: null }];
    previous.push({ month, categoryId, assigned: own?.assigned ?? 0 });
    if (moveTo) {
      const before = current.categories[moveTo]?.assigned ?? 0;
      changes.push({ categoryId: moveTo, assigned: before + left, version: null });
      previous.push({ month, categoryId: moveTo, assigned: before });
    }
    await writeAssignments(tx, month, changes);
  }
  await tx
    .update(categories)
    .set({ archivedAt: new Date(), hidden: true })
    .where(eq(categories.id, categoryId));
  return { released: left, previous };
}
