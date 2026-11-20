import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

async function createBudget(cookie: string, name = "Wspólny", currency?: string) {
  const res = await t.request({
    method: "POST",
    url: "/api/budgets",
    cookie,
    payload: currency ? { name, currency } : { name },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; role: string; currency: string; memberCount: number };
}

describe("budgets", () => {
  it("creator becomes owner; currency defaults to PLN", async () => {
    const { admin } = await t.setupCouple();
    const budget = await createBudget(admin.cookie);
    expect(budget).toMatchObject({ role: "owner", currency: "PLN", memberCount: 1 });

    const list = await t.request({ method: "GET", url: "/api/budgets", cookie: admin.cookie });
    expect(list.json()).toHaveLength(1);
  });

  it("rejects invalid currency", async () => {
    const { admin } = await t.setupCouple();
    const res = await t.request({
      method: "POST",
      url: "/api/budgets",
      cookie: admin.cookie,
      payload: { name: "X", currency: "XYZ" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("private budgets are invisible to other users (404, not 403)", async () => {
    const { admin, partner } = await t.setupCouple();
    const budget = await createBudget(admin.cookie, "Prywatny Filipa");

    const list = await t.request({ method: "GET", url: "/api/budgets", cookie: partner.cookie });
    expect(list.json()).toEqual([]);
    for (const [method, url] of [
      ["GET", `/api/budgets/${budget.id}`],
      ["GET", `/api/budgets/${budget.id}/members`],
      ["PATCH", `/api/budgets/${budget.id}`],
      ["DELETE", `/api/budgets/${budget.id}`],
    ] as const) {
      const res = await t.request({ method, url, cookie: partner.cookie, payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    const bogus = await t.request({
      method: "GET",
      url: "/api/budgets/not-a-uuid",
      cookie: partner.cookie,
    });
    expect(bogus.statusCode).toBe(404);
  });

  it("shared budget: two owners have identical full permissions", async () => {
    const { admin, partner } = await t.setupCouple();
    const budget = await createBudget(admin.cookie);

    const add = await t.request({
      method: "POST",
      url: `/api/budgets/${budget.id}/members`,
      cookie: admin.cookie,
      payload: { email: "ola@example.com", role: "owner" },
    });
    expect(add.statusCode).toBe(201);
    expect(add.json()).toHaveLength(2);

    // Partner sees it as owner and can rename it.
    const seen = await t.request({
      method: "GET",
      url: `/api/budgets/${budget.id}`,
      cookie: partner.cookie,
    });
    expect(seen.json()).toMatchObject({ role: "owner", memberCount: 2 });
    const rename = await t.request({
      method: "PATCH",
      url: `/api/budgets/${budget.id}`,
      cookie: partner.cookie,
      payload: { name: "Nasz budżet" },
    });
    expect(rename.statusCode).toBe(200);
    expect(rename.json().name).toBe("Nasz budżet");

    // With two owners, one can step down.
    const demote = await t.request({
      method: "PATCH",
      url: `/api/budgets/${budget.id}/members/${admin.user.id}`,
      cookie: partner.cookie,
      payload: { role: "editor" },
    });
    expect(demote.statusCode).toBe(200);
  });

  it("editors and viewers cannot manage members or delete the budget", async () => {
    const { admin, partner } = await t.setupCouple();
    const budget = await createBudget(admin.cookie);

    for (const role of ["editor", "viewer"] as const) {
      await t.request({
        method: "POST",
        url: `/api/budgets/${budget.id}/members`,
        cookie: admin.cookie,
        payload: { email: "ola@example.com", role },
      });
      const seen = await t.request({
        method: "GET",
        url: `/api/budgets/${budget.id}`,
        cookie: partner.cookie,
      });
      expect(seen.json().role).toBe(role);

      const promoteSelf = await t.request({
        method: "PATCH",
        url: `/api/budgets/${budget.id}/members/${partner.user.id}`,
        cookie: partner.cookie,
        payload: { role: "owner" },
      });
      expect(promoteSelf.statusCode).toBe(403);
      const removeOwner = await t.request({
        method: "DELETE",
        url: `/api/budgets/${budget.id}/members/${admin.user.id}`,
        cookie: partner.cookie,
      });
      expect(removeOwner.statusCode).toBe(403);
      const del = await t.request({
        method: "DELETE",
        url: `/api/budgets/${budget.id}`,
        cookie: partner.cookie,
      });
      expect(del.statusCode).toBe(403);

      // Reset for next iteration: partner leaves on their own.
      const leave = await t.request({
        method: "DELETE",
        url: `/api/budgets/${budget.id}/members/${partner.user.id}`,
        cookie: partner.cookie,
      });
      expect(leave.statusCode).toBe(204);
    }
  });

  it("protects the last owner", async () => {
    const { admin } = await t.setupCouple();
    const budget = await createBudget(admin.cookie);

    const demote = await t.request({
      method: "PATCH",
      url: `/api/budgets/${budget.id}/members/${admin.user.id}`,
      cookie: admin.cookie,
      payload: { role: "editor" },
    });
    expect(demote.statusCode).toBe(400);
    expect(demote.json().error).toBe("last_owner");

    const leave = await t.request({
      method: "DELETE",
      url: `/api/budgets/${budget.id}/members/${admin.user.id}`,
      cookie: admin.cookie,
    });
    expect(leave.statusCode).toBe(400);
  });

  it("adding members: unknown email → 404, duplicate → 409", async () => {
    const { admin } = await t.setupCouple();
    const budget = await createBudget(admin.cookie);
    const unknown = await t.request({
      method: "POST",
      url: `/api/budgets/${budget.id}/members`,
      cookie: admin.cookie,
      payload: { email: "nobody@example.com", role: "editor" },
    });
    expect(unknown.statusCode).toBe(404);

    const payload = { email: "ola@example.com", role: "editor" };
    const url = `/api/budgets/${budget.id}/members`;
    expect(
      (await t.request({ method: "POST", url, cookie: admin.cookie, payload })).statusCode,
    ).toBe(201);
    expect(
      (await t.request({ method: "POST", url, cookie: admin.cookie, payload })).statusCode,
    ).toBe(409);
  });

  it("owner can delete the budget", async () => {
    const { admin } = await t.setupCouple();
    const budget = await createBudget(admin.cookie);
    const del = await t.request({
      method: "DELETE",
      url: `/api/budgets/${budget.id}`,
      cookie: admin.cookie,
    });
    expect(del.statusCode).toBe(204);
    const list = await t.request({ method: "GET", url: "/api/budgets", cookie: admin.cookie });
    expect(list.json()).toEqual([]);
  });
});
