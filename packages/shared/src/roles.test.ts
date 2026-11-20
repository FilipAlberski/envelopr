import { describe, expect, it } from "vitest";
import { budgetPermissions, hasBudgetRole } from "./roles.ts";

describe("budget roles", () => {
  it("ranks owner > editor > viewer", () => {
    expect(hasBudgetRole("owner", "editor")).toBe(true);
    expect(hasBudgetRole("editor", "owner")).toBe(false);
    expect(hasBudgetRole("viewer", "viewer")).toBe(true);
    expect(hasBudgetRole(null, "viewer")).toBe(false);
  });

  it("maps to permissions", () => {
    expect(budgetPermissions("editor")).toEqual({
      canView: true,
      canEdit: true,
      canManageMembers: false,
    });
  });
});
