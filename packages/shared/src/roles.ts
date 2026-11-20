export const BUDGET_ROLES = ["viewer", "editor", "owner"] as const;
export type BudgetRole = (typeof BUDGET_ROLES)[number];

const RANK: Record<BudgetRole, number> = { viewer: 0, editor: 1, owner: 2 };

/** True when `role` grants at least the permissions of `required`. */
export function hasBudgetRole(role: BudgetRole | null | undefined, required: BudgetRole): boolean {
  if (!role) return false;
  return RANK[role] >= RANK[required];
}

export const budgetPermissions = (role: BudgetRole | null | undefined) => ({
  canView: hasBudgetRole(role, "viewer"),
  canEdit: hasBudgetRole(role, "editor"),
  canManageMembers: hasBudgetRole(role, "owner"),
});
