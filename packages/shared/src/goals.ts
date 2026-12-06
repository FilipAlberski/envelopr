import { monthsBetween } from "./month.ts";

export interface CategoryGoalFields {
  monthlyGoal: number | null;
  goalTarget: number | null;
  goalMonth: string | null;
}

/**
 * How much the category should get assigned in `month`, or null without a goal.
 *
 * A monthly goal is the same every month. A goal "target by month" (e.g. 1500 zł for
 * Christmas by 2026-12) spreads what is still missing evenly over the months left,
 * counting everything assigned before `month` — spending does not undo funding, so an
 * event that already started is not asked for its money again. After the goal month
 * there is nothing to ask for.
 */
export function goalForMonth(
  category: CategoryGoalFields,
  month: string,
  assignedBefore: number,
): number | null {
  if (category.monthlyGoal) return category.monthlyGoal;
  if (!category.goalTarget || !category.goalMonth) return null;
  const monthsLeft = monthsBetween(month, category.goalMonth) + 1;
  if (monthsLeft < 1) return null;
  const missing = category.goalTarget - assignedBefore;
  return missing <= 0 ? 0 : Math.ceil(missing / monthsLeft);
}
