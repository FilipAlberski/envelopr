import type {
  AccountDto,
  BudgetAuditEntryDto,
  BudgetMonthDto,
  BudgetReportsDto,
  CategoryGroupDto,
  MonthActivityDto,
  PayeeDto,
  ScheduleDto,
  TransactionDto,
  TransactionPageDto,
} from "@envelopr/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { postDueSchedules } from "../src/services/schedules.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let t: TestApp;
let cookie: string;
let budgetId: string;

beforeEach(async () => {
  t = await createTestApp();
  ({ cookie } = await t.register("Filip", "filip@example.com"));
  const res = await t.request({
    method: "POST",
    url: "/api/budgets",
    cookie,
    payload: { name: "Wspólny" },
  });
  budgetId = res.json().id;
});
afterEach(() => t.close());

async function call<T>(method: string, path: string, payload?: unknown, as = cookie) {
  const res = await t.request({
    method: method as "GET",
    url: `/api/budgets/${budgetId}${path}`,
    cookie: as,
    payload: payload as object,
  });
  return { status: res.statusCode, body: (res.body ? res.json() : undefined) as T };
}

async function ok<T>(method: string, path: string, payload?: unknown): Promise<T> {
  const res = await call<T>(method, path, payload);
  if (res.status >= 300)
    throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

const createAccount = (payload: Record<string, unknown>) =>
  ok<AccountDto>("POST", "/accounts", { type: "checking", ...payload });

const getAccount = (id: string) => ok<AccountDto>("GET", `/accounts/${id}`);

async function createCategory(groupName: string, name: string) {
  let groups = await ok<CategoryGroupDto[]>("POST", "/category-groups", { name: groupName });
  const group = groups.find((g) => g.name === groupName);
  groups = await ok<CategoryGroupDto[]>("POST", "/categories", { groupId: group?.id, name });
  const category = groups.flatMap((g) => g.categories).find((c) => c.name === name);
  if (!category) throw new Error("category not created");
  return category.id;
}

const addTx = (payload: Record<string, unknown>) =>
  ok<TransactionDto>("POST", "/transactions", { date: "2026-11-10", ...payload });

describe("categories", () => {
  it("every budget starts with the system Ready to Assign category only", async () => {
    const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ isSystem: true });
    expect(groups[0]?.categories).toEqual([expect.objectContaining({ systemKind: "inflow" })]);

    const inflowId = groups[0]?.categories[0]?.id;
    expect((await call("DELETE", `/categories/${inflowId}`)).status).toBe(400);
    expect((await call("PATCH", `/categories/${inflowId}`, { name: "x" })).status).toBe(400);
    expect((await call("DELETE", `/category-groups/${groups[0]?.id}`)).status).toBe(400);
  });

  it("creates, renames, hides and deletes categories (with reassignment)", async () => {
    const food = await createCategory("Codzienne", "Jedzenie");
    const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
    const groupId = groups.find((g) => g.name === "Codzienne")?.id;
    const after = await ok<CategoryGroupDto[]>("POST", "/categories", { groupId, name: "Chemia" });
    const chem = after.flatMap((g) => g.categories).find((c) => c.name === "Chemia")?.id;

    await ok("PATCH", `/categories/${food}`, { name: "Spożywcze", hidden: true });
    const account = await createAccount({ name: "Konto" });
    const tx = await addTx({ accountId: account.id, amount: -5000, categoryId: chem });

    // A non-empty group can't be removed.
    expect((await call("DELETE", `/category-groups/${groupId}`)).status).toBe(409);

    await ok("DELETE", `/categories/${chem}`, { reassignTo: food });
    const moved = await ok<TransactionDto>("GET", `/transactions/${tx.id}`);
    expect(moved.categoryId).toBe(food);

    const final = await ok<CategoryGroupDto[]>("GET", "/categories");
    expect(final.find((g) => g.id === groupId)?.categories).toEqual([
      expect.objectContaining({ id: food, name: "Spożywcze", hidden: true }),
    ]);
  });
});

describe("accounts", () => {
  it("books the opening balance as a cleared Ready to Assign inflow", async () => {
    const account = await createAccount({ name: "mBank", startingBalance: 1_234_56 });
    expect(account).toMatchObject({
      onBudget: true,
      balance: 1_234_56,
      clearedBalance: 1_234_56,
      unclearedBalance: 0,
    });
    const page = await ok<TransactionPageDto>("GET", `/transactions?accountId=${account.id}`);
    const [opening] = page.items;
    const payees = await ok<PayeeDto[]>("GET", "/payees");
    const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
    expect(opening?.categoryId).toBe(groups[0]?.categories[0]?.id);
    expect(payees.find((p) => p.id === opening?.payeeId)?.systemKind).toBe("starting_balance");
  });

  it("tracking accounts (loans, investments) have no categories", async () => {
    const loan = await createAccount({
      name: "Kredyt",
      type: "loan",
      startingBalance: -100_000_00,
    });
    expect(loan.onBudget).toBe(false);
    const page = await ok<TransactionPageDto>("GET", `/transactions?accountId=${loan.id}`);
    expect(page.items[0]?.categoryId).toBeNull();

    const food = await createCategory("Codzienne", "Jedzenie");
    const res = await call("POST", "/transactions", {
      accountId: loan.id,
      date: "2026-11-10",
      amount: -100,
      categoryId: food,
    });
    expect(res.status).toBe(400);
  });

  it("can only be closed at zero balance and can't be deleted with transfers", async () => {
    const a = await createAccount({ name: "A", startingBalance: 500 });
    const b = await createAccount({ name: "B" });
    expect((await call("PATCH", `/accounts/${a.id}`, { closed: true })).status).toBe(400);

    await addTx({ accountId: a.id, amount: -500, transferAccountId: b.id });
    const closed = await ok<AccountDto>("PATCH", `/accounts/${a.id}`, { closed: true });
    expect(closed.closed).toBe(true);
    // No new transactions on a closed account.
    expect(
      (await call("POST", "/transactions", { accountId: a.id, date: "2026-11-11", amount: 1 }))
        .status,
    ).toBe(400);

    expect((await call("DELETE", `/accounts/${b.id}`)).status).toBe(409);
    const c = await createAccount({ name: "C", startingBalance: 100 });
    expect((await call("DELETE", `/accounts/${c.id}`)).status).toBe(204);
    expect((await call("GET", `/accounts/${c.id}`)).status).toBe(404);
  });
});

describe("transactions", () => {
  it("creates payees by name (case-insensitive) and remembers their category", async () => {
    const account = await createAccount({ name: "Konto" });
    const food = await createCategory("Codzienne", "Jedzenie");
    const first = await addTx({
      accountId: account.id,
      amount: -45_99,
      payeeName: "Biedronka",
      categoryId: food,
      memo: "zakupy",
    });
    const second = await addTx({ accountId: account.id, amount: -12_00, payeeName: "biedronka" });
    expect(second.payeeId).toBe(first.payeeId);
    expect(first.createdBy?.name).toBe("Filip");

    const payees = await ok<PayeeDto[]>("GET", "/payees");
    expect(payees.find((p) => p.id === first.payeeId)).toMatchObject({
      name: "Biedronka",
      lastCategoryId: food,
    });
    expect((await getAccount(account.id)).balance).toBe(-57_99);
  });

  it("keeps both sides of a transfer in sync", async () => {
    const checking = await createAccount({ name: "ROR", startingBalance: 10_000_00 });
    const savings = await createAccount({ name: "Oszczędności", type: "savings" });
    const food = await createCategory("Codzienne", "Jedzenie");

    // On-budget ↔ on-budget transfers never carry a category.
    expect(
      (
        await call("POST", "/transactions", {
          accountId: checking.id,
          date: "2026-11-10",
          amount: -100,
          transferAccountId: savings.id,
          categoryId: food,
        })
      ).status,
    ).toBe(400);

    const out = await addTx({
      accountId: checking.id,
      amount: -2_000_00,
      transferAccountId: savings.id,
    });
    expect(out.transferTransactionId).toBeTruthy();
    const mirror = await ok<TransactionDto>("GET", `/transactions/${out.transferTransactionId}`);
    expect(mirror).toMatchObject({
      accountId: savings.id,
      amount: 2_000_00,
      transferAccountId: checking.id,
      transferTransactionId: out.id,
    });

    // Editing the mirrored side updates the original.
    await ok("PATCH", `/transactions/${mirror.id}`, { amount: 2_500_00, date: "2026-11-12" });
    const updated = await ok<TransactionDto>("GET", `/transactions/${out.id}`);
    expect(updated).toMatchObject({ amount: -2_500_00, date: "2026-11-12" });
    expect((await getAccount(checking.id)).balance).toBe(7_500_00);
    expect((await getAccount(savings.id)).balance).toBe(2_500_00);

    // Turning the transfer into a normal expense removes the mirror.
    await ok("PATCH", `/transactions/${out.id}`, { transferAccountId: null, categoryId: food });
    expect((await call("GET", `/transactions/${mirror.id}`)).status).toBe(404);
    expect((await getAccount(savings.id)).balance).toBe(0);

    // And back to a transfer; deleting one side deletes both.
    const again = await ok<TransactionDto>("PATCH", `/transactions/${out.id}`, {
      transferAccountId: savings.id,
      categoryId: null,
    });
    expect((await getAccount(savings.id)).balance).toBe(2_500_00);
    await ok("DELETE", `/transactions/${again.transferTransactionId}`);
    expect((await call("GET", `/transactions/${out.id}`)).status).toBe(404);
    expect((await getAccount(checking.id)).balance).toBe(10_000_00);
  });

  it("budget → tracking transfers carry the category on the budget side", async () => {
    const checking = await createAccount({ name: "ROR", startingBalance: 5_000_00 });
    const loan = await createAccount({ name: "Kredyt", type: "loan", startingBalance: -50_000_00 });
    const mortgage = await createCategory("Stałe", "Rata kredytu");
    const payment = await addTx({
      accountId: checking.id,
      amount: -1_500_00,
      transferAccountId: loan.id,
      categoryId: mortgage,
    });
    expect(payment.categoryId).toBe(mortgage);
    const mirror = await ok<TransactionDto>(
      "GET",
      `/transactions/${payment.transferTransactionId}`,
    );
    expect(mirror.categoryId).toBeNull();
    expect((await getAccount(loan.id)).balance).toBe(-48_500_00);

    const activity = await ok<MonthActivityDto>("GET", "/months/2026-11/activity");
    expect(activity.activity[mortgage]).toBe(-1_500_00);
  });

  it("splits one payment across categories", async () => {
    const account = await createAccount({ name: "Konto" });
    const food = await createCategory("Codzienne", "Jedzenie");
    const home = await createCategory("Dom", "Chemia");
    const bad = await call("POST", "/transactions", {
      accountId: account.id,
      date: "2026-11-10",
      amount: -100_00,
      subtransactions: [
        { categoryId: food, amount: -70_00 },
        { categoryId: home, amount: -20_00 },
      ],
    });
    expect(bad.status).toBe(400);

    const split = await addTx({
      accountId: account.id,
      amount: -100_00,
      payeeName: "Lidl",
      subtransactions: [
        { categoryId: food, amount: -70_00, memo: "jedzenie" },
        { categoryId: home, amount: -30_00 },
      ],
    });
    expect(split.categoryId).toBeNull();
    expect(split.subtransactions.map((s) => s.amount)).toEqual([-70_00, -30_00]);

    const activity = await ok<MonthActivityDto>("GET", "/months/2026-11/activity");
    expect(activity.activity).toMatchObject({ [food]: -70_00, [home]: -30_00 });
    expect(activity.uncategorizedCount).toBe(0);

    const byCategory = await ok<TransactionPageDto>("GET", `/transactions?categoryId=${home}`);
    expect(byCategory.items.map((i) => i.id)).toEqual([split.id]);

    // Changing the amount alone must keep the split consistent.
    expect((await call("PATCH", `/transactions/${split.id}`, { amount: -90_00 })).status).toBe(400);
    const unsplit = await ok<TransactionDto>("PATCH", `/transactions/${split.id}`, {
      amount: -90_00,
      subtransactions: [],
      categoryId: food,
    });
    expect(unsplit.subtransactions).toEqual([]);
    expect(unsplit.categoryId).toBe(food);
  });

  it("filters, searches and paginates the register", async () => {
    const account = await createAccount({ name: "Konto" });
    for (let day = 1; day <= 5; day++) {
      await addTx({
        accountId: account.id,
        date: `2026-11-0${day}`,
        amount: -day * 100,
        payeeName: day % 2 ? "Żabka" : "Orlen",
        memo: day === 3 ? "hot-dog 100%" : null,
      });
    }
    const first = await ok<TransactionPageDto>("GET", "/transactions?limit=2");
    expect(first.items.map((i) => i.date)).toEqual(["2026-11-05", "2026-11-04"]);
    expect(first.hasMore).toBe(true);
    const last = await ok<TransactionPageDto>("GET", "/transactions?limit=2&offset=4");
    expect(last.hasMore).toBe(false);

    expect((await ok<TransactionPageDto>("GET", "/transactions?q=orlen")).items).toHaveLength(2);
    expect((await ok<TransactionPageDto>("GET", "/transactions?q=100%25")).items).toHaveLength(1);
    const range = await ok<TransactionPageDto>(
      "GET",
      "/transactions?from=2026-11-02&to=2026-11-03",
    );
    expect(range.items).toHaveLength(2);
  });

  it("reconciles the cleared balance with an adjustment", async () => {
    const account = await createAccount({ name: "Konto", startingBalance: 1_000_00 });
    const a = await addTx({ accountId: account.id, amount: -100_00, cleared: "cleared" });
    await addTx({ accountId: account.id, amount: -50_00 });
    expect(await getAccount(account.id)).toMatchObject({
      balance: 850_00,
      clearedBalance: 900_00,
      unclearedBalance: -50_00,
    });

    const result = await ok<{ account: AccountDto; adjustment: number }>(
      "POST",
      `/accounts/${account.id}/reconcile`,
      { balance: 895_00 },
    );
    expect(result.adjustment).toBe(-5_00);
    expect(result.account).toMatchObject({ clearedBalance: 895_00, balance: 845_00 });
    expect(result.account.lastReconciledAt).toBeTruthy();
    expect((await ok<TransactionDto>("GET", `/transactions/${a.id}`)).cleared).toBe("reconciled");
  });

  it("clears ticked transactions before reconciling so they are not booked twice", async () => {
    const account = await createAccount({ name: "Konto", startingBalance: 1_000_00 });
    const atBank = await addTx({ accountId: account.id, amount: -100_00 });
    const pending = await addTx({ accountId: account.id, amount: -50_00 });

    const uncleared = await ok<{ items: TransactionDto[] }>(
      "GET",
      `/transactions?accountId=${account.id}&cleared=uncleared`,
    );
    expect(uncleared.items.map((tx) => tx.id).sort()).toEqual([atBank.id, pending.id].sort());

    const result = await ok<{ account: AccountDto; adjustment: number }>(
      "POST",
      `/accounts/${account.id}/reconcile`,
      { balance: 900_00, clearTransactionIds: [atBank.id] },
    );
    expect(result.adjustment).toBe(0);
    expect(result.account).toMatchObject({ clearedBalance: 900_00, balance: 850_00 });
    expect((await ok<TransactionDto>("GET", `/transactions/${atBank.id}`)).cleared).toBe(
      "reconciled",
    );
    expect((await ok<TransactionDto>("GET", `/transactions/${pending.id}`)).cleared).toBe(
      "uncleared",
    );

    const other = await createAccount({ name: "Inne", startingBalance: 0 });
    const foreign = await addTx({ accountId: other.id, amount: -1_00 });
    const res = await call("POST", `/accounts/${account.id}/reconcile`, {
      balance: 900_00,
      clearTransactionIds: [foreign.id],
    });
    expect(res.status).toBe(400);
  });
});

describe("permissions", () => {
  it("viewers read, editors write, outsiders see nothing", async () => {
    const token = await t.invite(cookie);
    const ola = await t.register("Ola", "ola@example.com", { inviteToken: token });
    const token2 = await t.invite(cookie);
    const outsider = await t.register("Obcy", "obcy@example.com", { inviteToken: token2 });
    await ok("POST", "/members", { email: "ola@example.com", role: "viewer" });

    const categoryId = await createCategory("Codzienne", "Jedzenie");
    const month = "/months/2026-11";
    expect((await call("GET", month, undefined, ola.cookie)).status).toBe(200);
    expect(
      (await call("PATCH", month, [{ categoryId, assigned: 100, version: null }], ola.cookie))
        .status,
    ).toBe(403);
    expect((await call("GET", month, undefined, outsider.cookie)).status).toBe(404);
    const account = await createAccount({ name: "Konto", startingBalance: 100 });
    expect((await call("GET", "/accounts", undefined, ola.cookie)).status).toBe(200);
    const write = await call(
      "POST",
      "/transactions",
      { accountId: account.id, date: "2026-11-10", amount: -1 },
      ola.cookie,
    );
    expect(write.status).toBe(403);
    expect((await call("POST", "/accounts", { name: "X", type: "cash" }, ola.cookie)).status).toBe(
      403,
    );

    await ok("PATCH", `/members/${ola.user.id}`, { role: "editor" });
    expect(
      (
        await call(
          "POST",
          "/transactions",
          { accountId: account.id, date: "2026-11-10", amount: -1 },
          ola.cookie,
        )
      ).status,
    ).toBe(201);

    expect((await call("GET", "/transactions", undefined, outsider.cookie)).status).toBe(404);
    expect((await call("GET", `/accounts/${account.id}`, undefined, outsider.cookie)).status).toBe(
      404,
    );
  });

  it("ids from another budget are not accepted", async () => {
    const foreign = await createAccount({ name: "Moje" });
    const other = await t.request({
      method: "POST",
      url: "/api/budgets",
      cookie,
      payload: { name: "Prywatny" },
    });
    const otherId = other.json().id;
    const res = await t.request({
      method: "POST",
      url: `/api/budgets/${otherId}/transactions`,
      cookie,
      payload: { accountId: foreign.id, date: "2026-11-10", amount: -1 },
    });
    expect(res.statusCode).toBe(404);
    const garbage = await call("GET", "/accounts/not-a-uuid");
    expect(garbage.status).toBe(404);
  });
});

describe("monthly budget", () => {
  it("reserves future assignments without counting future transactions", async () => {
    const account = await createAccount({
      name: "Konto",
      startingBalance: 100000,
      startingDate: "2026-11-01",
    });
    const food = await createCategory("Codzienne", "Jedzenie");
    await ok("PATCH", "/months/2026-12", [{ categoryId: food, assigned: 60000, version: null }]);
    expect(await ok<BudgetMonthDto>("GET", "/months/2026-11")).toMatchObject({
      readyToAssign: 40000,
      assignedInFuture: 60000,
      categories: { [food]: { available: 0, assigned: 0 } },
    });
    expect(await ok<BudgetMonthDto>("GET", "/months/2026-12")).toMatchObject({
      readyToAssign: 40000,
      assignedInFuture: 0,
      categories: { [food]: { available: 60000, assigned: 60000 } },
    });
    await addTx({ accountId: account.id, date: "2026-12-02", amount: -20000, categoryId: food });
    expect(await ok<BudgetMonthDto>("GET", "/months/2026-11")).toMatchObject({
      readyToAssign: 40000,
      assignedInFuture: 60000,
      categories: { [food]: { activity: 0 } },
    });

    // Income already entered for December pays for December's assignments first.
    const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
    const inflow = groups.flatMap((g) => g.categories).find((c) => c.systemKind === "inflow");
    await addTx({
      accountId: account.id,
      date: "2026-12-10",
      amount: 50000,
      categoryId: inflow?.id,
    });
    expect(await ok<BudgetMonthDto>("GET", "/months/2026-11")).toMatchObject({
      readyToAssign: 90000,
      assignedInFuture: 10000,
    });
    expect(await ok<BudgetMonthDto>("GET", "/months/2026-12")).toMatchObject({
      readyToAssign: 90000,
    });

    // Unassigning in a later month does not make the money assignable earlier.
    await ok("PATCH", "/months/2027-01", [{ categoryId: food, assigned: -40000, version: null }]);
    expect(await ok<BudgetMonthDto>("GET", "/months/2026-11")).toMatchObject({
      readyToAssign: 90000,
      assignedInFuture: 10000,
    });
  });

  it("reconciles available cash with current categories and future assignments after ledger edits", async () => {
    const cash = await createAccount({
      name: "Bank",
      startingBalance: 100000,
      startingDate: "2026-11-01",
    });
    const tracking = await createAccount({ name: "Lokata", onBudget: false });
    const food = await createCategory("Codzienne", "Jedzenie");
    const bills = await createCategory("Opłaty", "Prąd");
    const november = "/months/2026-11";
    await ok("PATCH", november, [{ categoryId: food, assigned: 10000, version: null }]);
    await ok("PATCH", november, [{ categoryId: bills, assigned: 20000, version: null }]);
    await ok("PATCH", "/months/2026-12", [{ categoryId: bills, assigned: 15000, version: null }]);

    async function expectCashBalance(expected: number) {
      const accounts = await ok<AccountDto[]>("GET", "/accounts");
      const balance = accounts
        .filter((account) => account.onBudget)
        .reduce((sum, account) => sum + account.balance, 0);
      const month = await ok<BudgetMonthDto>("GET", november);
      const available = Object.values(month.categories).reduce(
        (sum, category) => sum + category.available,
        0,
      );
      expect(balance).toBe(expected);
      expect(balance).toBe(month.readyToAssign + available + month.assignedInFuture);
      return month;
    }

    await expectCashBalance(100000);
    await addTx({
      accountId: cash.id,
      amount: -16000,
      subtransactions: [
        { categoryId: food, amount: -11000 },
        { categoryId: bills, amount: -5000 },
      ],
    });
    expect((await expectCashBalance(84000)).categories[food]?.available).toBe(-1000);
    await addTx({
      accountId: cash.id,
      amount: -7000,
      categoryId: bills,
      transferAccountId: tracking.id,
    });
    await expectCashBalance(77000);
    await addTx({ accountId: cash.id, amount: 3000, categoryId: food });
    await expectCashBalance(80000);
    await ok("DELETE", `/categories/${food}`, { reassignTo: bills });
    const after = await expectCashBalance(80000);
    expect(after.categories[food]).toBeUndefined();
    expect(after.categories[bills]).toMatchObject({ activity: -20000, available: 0 });
    expect(after.assignedInFuture).toBe(15000);
  });

  it("rolls balances forward, moves money atomically and rejects stale writes", async () => {
    const food = await createCategory("Codzienne", "Jedzenie");
    const bills = await createCategory("Rachunki", "Prąd");
    // A fixed date: by default the starting balance is booked today, which may be after November.
    const account = await createAccount({
      name: "Konto",
      startingBalance: 10000,
      startingDate: "2026-11-01",
    });
    const path = "/months/2026-11";
    const start = await ok<BudgetMonthDto>("GET", path);
    expect(start.categories[food]).toEqual({
      version: null,
      assigned: 0,
      activity: 0,
      available: 0,
      goal: null,
    });

    const writes = await Promise.all([
      call("PATCH", path, [{ categoryId: food, assigned: 5000, version: null }]),
      call("PATCH", path, [{ categoryId: food, assigned: 5000, version: null }]),
    ]);
    expect(writes.map((result) => result.status).sort()).toEqual([204, 409]);

    await addTx({
      accountId: account.id,
      amount: -3000,
      subtransactions: [
        { categoryId: food, amount: -2000 },
        { categoryId: bills, amount: -1000 },
      ],
    });
    const before = await ok<BudgetMonthDto>("GET", path);
    expect(before.categories[food]).toMatchObject({ activity: -2000, available: 3000 });
    expect(before.categories[bills]).toMatchObject({ activity: -1000, available: -1000 });

    const changes = [
      { categoryId: food, assigned: 4500, version: before.categories[food]?.version },
      { categoryId: bills, assigned: 500, version: null },
    ];
    expect(
      (
        await call("PATCH", path, [
          { ...changes[0], assigned: 1000 },
          { ...changes[1], assigned: 4000 },
        ])
      ).status,
    ).toBe(409);
    expect((await call("PATCH", path, changes)).status).toBe(204);
    expect((await call("PATCH", path, changes)).status).toBe(409);
    const after = await ok<BudgetMonthDto>("GET", path);
    expect(after.categories[bills]).toMatchObject({ assigned: 500, available: -500 });

    const next = await ok<BudgetMonthDto>("GET", "/months/2026-12");
    expect(next.readyToAssign).toBe(after.readyToAssign - 500);
    expect(next.categories[food]).toMatchObject({ assigned: 0, available: 2500 });
    expect(next.categories[bills]).toMatchObject({ assigned: 0, available: 0 });
  });
});

describe("credit card payments", () => {
  it("reserves funded split spending, applies refunds and reduces the reserve when the card is paid", async () => {
    const cash = await createAccount({
      name: "Konto",
      startingBalance: 20000,
      startingDate: "2026-11-01",
    });
    const card = await createAccount({
      name: "Visa",
      type: "credit_card",
      startingBalance: -3000,
      startingDate: "2026-11-01",
    });
    const food = await createCategory("Codzienne", "Jedzenie");
    const bills = await createCategory("Rachunki", "Prąd");
    const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
    const payment = groups
      .flatMap((group) => group.categories)
      .find((category) => category.paymentAccountId === card.id);
    if (!payment) throw new Error("Payment category was not created");
    const path = "/months/2026-11";

    expect((await ok<BudgetMonthDto>("GET", path)).readyToAssign).toBe(20000);
    expect((await call("DELETE", `/categories/${payment.id}`)).status).toBe(400);
    expect(
      (
        await call("POST", "/transactions", {
          accountId: cash.id,
          date: "2026-11-02",
          amount: -5,
          categoryId: payment.id,
        })
      ).status,
    ).toBe(404);

    await ok("PATCH", path, [{ categoryId: food, assigned: 5000, version: null }]);
    await ok("PATCH", path, [{ categoryId: payment.id, assigned: 3000, version: null }]);
    await addTx({
      accountId: card.id,
      amount: -6000,
      subtransactions: [
        { categoryId: food, amount: -4000 },
        { categoryId: bills, amount: -2000 },
      ],
    });
    await addTx({ accountId: card.id, date: "2026-11-11", amount: 1000, categoryId: food });

    const purchase = await ok<BudgetMonthDto>("GET", path);
    expect(purchase.readyToAssign).toBe(12000);
    expect(purchase.categories[food]).toMatchObject({ activity: -3000, available: 2000 });
    expect(purchase.categories[bills]).toMatchObject({ activity: -2000, available: -2000 });
    expect(purchase.categories[payment.id]).toMatchObject({ activity: 3000, available: 6000 });
    expect((await ok<BudgetMonthDto>("GET", "/months/2026-12")).readyToAssign).toBe(12000);

    const transfer = await addTx({
      accountId: cash.id,
      date: "2026-11-12",
      amount: -6000,
      transferAccountId: card.id,
    });
    expect((await getAccount(card.id)).balance).toBe(-2000);
    const paid = await ok<BudgetMonthDto>("GET", path);
    expect(paid.categories[payment.id]).toMatchObject({ activity: -3000, available: 0 });
    expect(paid.readyToAssign).toBe(12000);

    await ok("DELETE", `/transactions/${transfer.id}`);
    expect((await ok<BudgetMonthDto>("GET", path)).categories[payment.id]?.available).toBe(6000);

    await ok("PATCH", `/accounts/${card.id}`, { name: "Visa wspólna" });
    expect(
      (await ok<CategoryGroupDto[]>("GET", "/categories")).flatMap((group) => group.categories),
    ).toContainEqual(expect.objectContaining({ id: payment.id, name: "Visa wspólna" }));
  });

  it("treats a positive card balance as cash and creates no reserve for a tracking card", async () => {
    const card = await createAccount({
      name: "Visa",
      type: "credit_card",
      startingBalance: 3000,
      startingDate: "2026-11-01",
    });
    const tracking = await createAccount({
      name: "Tracking",
      type: "credit_card",
      startingBalance: -5000,
      onBudget: false,
    });
    const food = await createCategory("Codzienne", "Jedzenie");
    const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
    const categories = groups.flatMap((group) => group.categories);
    const payment = categories.find((category) => category.paymentAccountId === card.id);
    if (!payment) throw new Error("Payment category was not created");
    expect(categories.some((category) => category.paymentAccountId === tracking.id)).toBe(false);

    const path = "/months/2026-11";
    await ok("PATCH", path, [{ categoryId: food, assigned: 3000, version: null }]);
    await addTx({ accountId: card.id, amount: -4000, categoryId: food });
    const month = await ok<BudgetMonthDto>("GET", path);
    expect(month.readyToAssign).toBe(0);
    expect(month.categories[food]).toMatchObject({ activity: -4000, available: -1000 });
    expect(month.categories[payment.id]?.available).toBe(0);
    expect((await ok<BudgetMonthDto>("GET", "/months/2026-12")).readyToAssign).toBe(0);
  });
});

describe("budget insights and organization", () => {
  it("reports net spending, operating flows and end-of-month net worth", async () => {
    const cash = await createAccount({
      name: "Główne",
      startingDate: "2026-10-01",
      startingBalance: 10000,
    });
    const tracking = await createAccount({ name: "Lokata", onBudget: false });
    const food = await createCategory("Codzienne", "Jedzenie");
    await addTx({ accountId: cash.id, amount: -2000, categoryId: food });
    await addTx({ accountId: cash.id, amount: 500, categoryId: food });
    await addTx({
      accountId: cash.id,
      amount: -3000,
      categoryId: food,
      transferAccountId: tracking.id,
    });
    const report = await ok<BudgetReportsDto>("GET", "/reports?month=2026-11&months=2");
    expect(report.spending).toEqual([{ categoryId: food, name: "Jedzenie", amount: 4500 }]);
    expect(report.months).toEqual([
      { month: "2026-10", income: 0, expense: 0, netWorth: 10000 },
      { month: "2026-11", income: 500, expense: 5000, netWorth: 8500 },
    ]);
    const audit = await ok<{ entries: BudgetAuditEntryDto[] }>("GET", "/audit");
    expect(audit.entries).toContainEqual(
      expect.objectContaining({ author: "Filip", action: "transaction.create" }),
    );
    const newest = audit.entries[0];
    if (!newest) throw new Error("Audit history is empty");
    const older = await ok<{ entries: BudgetAuditEntryDto[] }>("GET", `/audit?after=${newest.id}`);
    expect(older.entries.map(({ id }) => id)).toEqual(audit.entries.slice(1).map(({ id }) => id));
  });

  it("moves categories across groups and keeps their monthly goals", async () => {
    const food = await createCategory("Codzienne", "Jedzenie");
    const bills = await createCategory("Rachunki", "Prąd");
    const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
    const groupId = groups.find((group) =>
      group.categories.some((category) => category.id === bills),
    )?.id;
    await ok("PATCH", `/categories/${food}`, { monthlyGoal: 20000 });
    const moved = await ok<CategoryGroupDto[]>("POST", "/categories/reorder", {
      categoryId: food,
      groupId,
      beforeId: bills,
    });
    expect(
      moved
        .find((group) => group.id === groupId)
        ?.categories.map(({ id, monthlyGoal }) => [id, monthlyGoal]),
    ).toEqual([
      [food, 20000],
      [bills, null],
    ]);
  });

  it("updates selected transactions atomically and rejects reconciled rows", async () => {
    const account = await createAccount({ name: "Rachunek" });
    const a = await addTx({ accountId: account.id, amount: -100 });
    const b = await addTx({ accountId: account.id, amount: -200 });
    const path = "/transactions/bulk-cleared";
    expect((await call("POST", path, { ids: [a.id, b.id], cleared: "cleared" })).status).toBe(204);
    expect((await ok<TransactionDto>("GET", `/transactions/${b.id}`)).cleared).toBe("cleared");
    await ok("POST", `/accounts/${account.id}/reconcile`, { balance: -300 });
    expect((await call("POST", path, { ids: [a.id, b.id], cleared: "uncleared" })).status).toBe(
      409,
    );
    expect((await ok<TransactionDto>("GET", `/transactions/${a.id}`)).cleared).toBe("reconciled");
  });
});

describe("statement import and export", () => {
  it("matches statement rows to transactions entered by hand or by a schedule", async () => {
    const account = await createAccount({ name: "Rachunek" });
    const food = await createCategory("Codzienne", "Jedzenie");
    const manual = await addTx({
      accountId: account.id,
      date: "2026-11-18",
      amount: -5000,
      categoryId: food,
      payeeName: "Biedronka",
    });
    await addTx({ accountId: account.id, date: "2026-11-10", amount: -1999 });
    await addTx({ accountId: account.id, date: "2026-11-10", amount: -1999 });
    await addTx({ accountId: account.id, date: "2026-11-01", amount: -700 });
    await ok<ScheduleDto>("POST", "/schedules", {
      accountId: account.id,
      startDate: "2026-11-15",
      interval: "monthly",
      amount: -250000,
      payeeName: "Czynsz",
      enabled: true,
    });
    await postDueSchedules(t.db, "2026-11-20", (_id, error) => {
      throw error;
    });

    const payload = {
      accountId: account.id,
      rows: [
        { date: "2026-11-20", amount: -5000, payeeName: "BIEDRONKA 1234 WARSZAWA" },
        { date: "2026-11-11", amount: -1999, payeeName: "Netflix" },
        { date: "2026-11-11", amount: -1999, payeeName: "Netflix" },
        // 19 days away from the manual entry: too far to be the same payment.
        { date: "2026-11-20", amount: -700, payeeName: "Kiosk" },
        { date: "2026-11-16", amount: -250000, payeeName: "Spółdzielnia" },
      ],
    };
    expect(await ok("POST", "/data/import", payload)).toEqual({
      imported: 1,
      matched: 4,
      skipped: 0,
    });
    const page = await ok<TransactionPageDto>("GET", `/transactions?accountId=${account.id}`);
    expect(page.items).toHaveLength(6);
    expect(page.items.filter((item) => item.cleared === "cleared")).toHaveLength(5);
    expect(await ok<TransactionDto>("GET", `/transactions/${manual.id}`)).toMatchObject({
      date: "2026-11-18",
      categoryId: food,
      cleared: "cleared",
    });
    const balance = (await getAccount(account.id)).balance;

    expect(await ok("POST", "/data/import", payload)).toEqual({
      imported: 0,
      matched: 0,
      skipped: 5,
    });
    expect((await getAccount(account.id)).balance).toBe(balance);
  });

  it("deduplicates retries and concurrent imports while preserving identical statement rows", async () => {
    const account = await createAccount({ name: "Rachunek" });
    const row = {
      date: "2026-11-20",
      amount: -1234,
      payeeName: "Sklep",
      memo: '=DANGEROUS("formula")',
    };
    const payload = {
      accountId: account.id,
      rows: [row, row, { ...row, externalId: "bank-1" }, { ...row, externalId: "bank-1" }],
    };
    const imports = await Promise.all([
      ok<{ imported: number; skipped: number }>("POST", "/data/import", payload),
      ok<{ imported: number; skipped: number }>("POST", "/data/import", payload),
    ]);
    expect(imports.map((result) => result.imported).sort()).toEqual([0, 3]);
    expect((await getAccount(account.id)).balance).toBe(-3702);
    const backup = await ok<{
      version: number;
      transactions: { importId: string; source: string; categoryId: string | null }[];
      history: { action: string }[];
    }>("GET", "/data/backup.json");
    expect(backup.version).toBe(1);
    expect(new Set(backup.transactions.map((entry) => entry.importId)).size).toBe(3);
    expect(backup.transactions).toEqual(
      Array.from({ length: 3 }, () => expect.objectContaining({ source: "csv", categoryId: null })),
    );
    expect(backup.history.filter(({ action }) => action === "transaction.import")).toHaveLength(1);
    const csv = await t.request({
      method: "GET",
      url: `/api/budgets/${budgetId}/data/transactions.csv`,
      cookie,
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body).toContain(',-12.34,"PLN"');
    expect(csv.body).toContain(`"'=DANGEROUS(""formula"")"`);
  });

  it("enforces account scope and separates viewer exports from owner backups", async () => {
    const token = await t.invite(cookie);
    const viewer = await t.register("Ola", "viewer@example.com", { inviteToken: token });
    await ok("POST", "/members", { email: "viewer@example.com", role: "viewer" });
    const account = await createAccount({ name: "Rachunek" });
    const payload = { accountId: account.id, rows: [{ date: "2026-11-20", amount: 100 }] };
    expect((await call("POST", "/data/import", payload, viewer.cookie)).status).toBe(403);
    expect((await call("GET", "/data/backup.json", undefined, viewer.cookie)).status).toBe(403);
    const exported = await call<Record<string, unknown>>(
      "GET",
      "/data/budget.json",
      undefined,
      viewer.cookie,
    );
    expect(exported.status).toBe(200);
    expect(exported.body).not.toHaveProperty("members");
    expect(exported.body).not.toHaveProperty("history");
    const other = await t.request({
      method: "POST",
      url: "/api/budgets",
      cookie,
      payload: { name: "Other" },
    });
    const foreignImport = await t.request({
      method: "POST",
      url: `/api/budgets/${other.json().id}/data/import`,
      cookie,
      payload,
    });
    expect(foreignImport.statusCode).toBe(404);
  });
});

describe("scheduled transactions", () => {
  it("posts due occurrences exactly once, skips occurrences missed during a pause, and preserves original dates", async () => {
    const account = await createAccount({ name: "Konto" });
    const food = await createCategory("Codzienne", "Jedzenie");
    const input = {
      accountId: account.id,
      startDate: "2026-01-31",
      interval: "monthly",
      amount: -6500,
      categoryId: food,
      payeeName: "Abonament",
      enabled: true,
    };
    const rule = await ok<ScheduleDto>("POST", "/schedules", input);
    function fail(_id: string, error: unknown) {
      throw error;
    }
    await Promise.all([
      postDueSchedules(t.db, "2026-02-28", fail),
      postDueSchedules(t.db, "2026-02-28", fail),
    ]);
    expect((await ok<ScheduleDto[]>("GET", "/schedules"))[0]?.nextDate).toBe("2026-03-31");
    const path = `/schedules/${rule.id}`;
    await ok("PUT", path, { ...input, enabled: false });
    await postDueSchedules(t.db, "2026-04-30", fail);
    expect((await getAccount(account.id)).balance).toBe(-13000);
    // Resumed mid-April: March is skipped, April 30 is still ahead.
    t.setToday("2026-04-15");
    const resumed = await ok<ScheduleDto>("PUT", path, { ...input, amount: -7000 });
    expect(resumed).toMatchObject({ enabled: true, nextDate: "2026-04-30" });
    await postDueSchedules(t.db, "2026-04-30", fail);
    expect((await getAccount(account.id)).balance).toBe(-20000);
    // Editing an active schedule keeps its position in the series.
    await ok("PUT", path, { ...input, amount: -7000, memo: "Nowa umowa" });
    expect((await ok<ScheduleDto[]>("GET", "/schedules"))[0]?.nextDate).toBe("2026-05-31");
    const backup = await ok<{
      transactions: { date: string; amount: number; source: string; categoryId: string }[];
      schedules: ScheduleDto[];
    }>("GET", "/data/backup.json");
    expect(backup.schedules[0]?.nextDate).toBe("2026-05-31");
    expect(
      backup.transactions.map(({ date, amount, source, categoryId }) => [
        date,
        amount,
        source,
        categoryId,
      ]),
    ).toEqual([
      ["2026-01-31", -6500, "scheduled", food],
      ["2026-02-28", -6500, "scheduled", food],
      ["2026-04-30", -7000, "scheduled", food],
    ]);
    const replacement = await createCategory("Nowe", "Abonamenty");
    await ok("DELETE", `/categories/${food}`, { reassignTo: replacement });
    expect((await ok<ScheduleDto[]>("GET", "/schedules"))[0]?.categoryId).toBe(replacement);
    await ok("DELETE", path);
    await postDueSchedules(t.db, "2026-06-30", fail);
    expect((await getAccount(account.id)).balance).toBe(-20000);
  });

  it("rejects writes by viewers and accounts outside the budget", async () => {
    const partner = await t.register("Ola", "viewer@example.com", {
      inviteToken: await t.invite(cookie),
    });
    await ok("POST", "/members", { email: "viewer@example.com", role: "viewer" });
    const account = await createAccount({ name: "Bank" });
    const payload = {
      accountId: account.id,
      startDate: "2026-12-15",
      interval: "weekly",
      amount: -500,
    };
    expect((await call("POST", "/schedules", payload, partner.cookie)).status).toBe(403);
    expect((await call("GET", "/schedules", undefined, partner.cookie)).status).toBe(200);
    const other = await t.request({
      method: "POST",
      url: "/api/budgets",
      cookie,
      payload: { name: "Private" },
    });
    expect(
      (
        await t.request({
          method: "POST",
          url: `/api/budgets/${other.json().id}/schedules`,
          cookie,
          payload,
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe("offline submissions", () => {
  it("creates a transaction with a client id once, however often it is retried", async () => {
    const account = await createAccount({ name: "Konto" });
    const id = crypto.randomUUID();
    const body = {
      id,
      accountId: account.id,
      date: "2026-11-20",
      amount: -1500,
      payeeName: "Kiosk",
    };
    const first = await call<TransactionDto>("POST", "/transactions", body);
    expect(first.status).toBe(201);
    expect(first.body.id).toBe(id);
    const retries = await Promise.all([
      call<TransactionDto>("POST", "/transactions", body),
      call<TransactionDto>("POST", "/transactions", body),
    ]);
    expect(retries.map((r) => [r.status, r.body.id])).toEqual([
      [200, id],
      [200, id],
    ]);
    const racing = crypto.randomUUID();
    const raced = await Promise.all(
      [1, 2, 3].map(() => call<TransactionDto>("POST", "/transactions", { ...body, id: racing })),
    );
    expect(raced.map((r) => r.body.id)).toEqual([racing, racing, racing]);
    expect((await getAccount(account.id)).balance).toBe(-3000);

    const other = await t.request({
      method: "POST",
      url: "/api/budgets",
      cookie,
      payload: { name: "Prywatny" },
    });
    const otherAccount = await t.request({
      method: "POST",
      url: `/api/budgets/${other.json().id}/accounts`,
      cookie,
      payload: { name: "Inne", type: "checking" },
    });
    const foreign = await t.request({
      method: "POST",
      url: `/api/budgets/${other.json().id}/transactions`,
      cookie,
      payload: { ...body, accountId: otherAccount.json().id },
    });
    expect(foreign.statusCode).toBe(409);
  });
});

describe("quick budgeting", () => {
  it("sets many assignments at once with version checks", async () => {
    await createAccount({ name: "Konto", startingBalance: 100000, startingDate: "2026-11-01" });
    const food = await createCategory("Codzienne", "Jedzenie");
    const bills = await createCategory("Opłaty", "Prąd");
    await ok("PATCH", "/months/2026-11", [{ categoryId: food, assigned: 10000, version: null }]);
    const before = await ok<BudgetMonthDto>("GET", "/months/2026-11");
    const path = "/months/2026-11/assignments";
    const changes = [
      { categoryId: food, assigned: 30000, version: before.categories[food]?.version ?? null },
      { categoryId: bills, assigned: 20000, version: null },
    ];
    expect((await call("PUT", path, { changes })).status).toBe(204);
    expect(await ok<BudgetMonthDto>("GET", "/months/2026-11")).toMatchObject({
      readyToAssign: 50000,
      categories: { [food]: { assigned: 30000 }, [bills]: { assigned: 20000 } },
    });

    // A stale version rejects the whole batch.
    const stale = await call<{ error: string }>("PUT", path, { changes });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("assignment_conflict");
    expect((await call("PUT", path, { changes: [changes[0], changes[0]] })).status).toBe(400);

    const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
    const inflow = groups.flatMap((g) => g.categories).find((c) => c.systemKind === "inflow");
    const system = [{ categoryId: inflow?.id, assigned: 1, version: null }];
    expect((await call("PUT", path, { changes: system })).status).toBe(404);

    const { entries } = await ok<{ entries: BudgetAuditEntryDto[] }>("GET", "/audit");
    expect(entries.some((entry) => entry.action === "assignment.bulk")).toBe(true);

    const token = await t.invite(cookie);
    const viewer = await t.register("Ola", "viewer@example.com", { inviteToken: token });
    await ok("POST", "/members", { email: "viewer@example.com", role: "viewer" });
    expect((await call("PUT", path, { changes }, viewer.cookie)).status).toBe(403);
  });
});

describe("category goals by date and archive", () => {
  const month = (m: string) => ok<BudgetMonthDto>("GET", `/months/${m}`);
  async function assign(m: string, categoryId: string, assigned: number) {
    const version = (await month(m)).categories[categoryId]?.version ?? null;
    await ok("PATCH", `/months/${m}`, [{ categoryId, assigned, version }]);
  }

  it("spreads a target by month over the months left, counting earlier assignments", async () => {
    const xmas = await createCategory("Wydarzenia", "Wigilia 2026");
    await ok("PATCH", `/categories/${xmas}`, { goalTarget: 1500_00, goalMonth: "2026-12" });
    expect((await month("2026-10")).categories[xmas]?.goal).toBe(500_00);
    await assign("2026-10", xmas, 300_00);
    // 1200 missing over November and December.
    expect((await month("2026-11")).categories[xmas]?.goal).toBe(600_00);
    await assign("2026-11", xmas, 1200_00);
    expect((await month("2026-12")).categories[xmas]?.goal).toBe(0);
    expect((await month("2027-01")).categories[xmas]?.goal).toBeNull();

    // A monthly goal replaces the dated one, and the other way round.
    const after = await ok<CategoryGroupDto[]>("PATCH", `/categories/${xmas}`, {
      monthlyGoal: 100_00,
    });
    expect(after.flatMap((g) => g.categories).find((c) => c.id === xmas)).toMatchObject({
      monthlyGoal: 100_00,
      goalTarget: null,
      goalMonth: null,
    });
    expect((await call("PATCH", `/categories/${xmas}`, { goalTarget: 100_00 })).status).toBe(400);
  });

  it("archives a finished event, releasing the leftover, and restores it", async () => {
    const account = await createAccount({ name: "Konto", balance: 5000_00 });
    const xmas = await createCategory("Wydarzenia", "Wigilia 2026");
    const food = await createCategory("Codzienne", "Jedzenie");
    await assign("2026-11", xmas, 1000_00);
    await assign("2027-01", xmas, 50_00);
    await addTx({ accountId: account.id, amount: -800_00, categoryId: xmas });
    const before = await month("2026-11");

    // Overspent categories must be covered first.
    await addTx({ accountId: account.id, amount: -300_00, categoryId: xmas });
    const overspent = await call("POST", `/categories/${xmas}/archive`, { month: "2026-11" });
    expect(overspent.status).toBe(409);
    await assign("2026-11", xmas, 1100_00);
    await assign("2026-11", xmas, 1150_00); // 50 left over

    const groups = await ok<CategoryGroupDto[]>("POST", `/categories/${xmas}/archive`, {
      month: "2026-11",
      moveTo: food,
    });
    const archived = groups.flatMap((g) => g.categories).find((c) => c.id === xmas);
    expect(archived).toMatchObject({ hidden: true, archivedAt: expect.any(String) });

    const after = await month("2026-11");
    expect(after.categories[xmas]?.available).toBe(0);
    expect(after.categories[food]?.assigned).toBe(50_00);
    // The future assignment went back to Ready to Assign, nothing else changed.
    expect((await month("2027-01")).categories[xmas]?.assigned).toBe(0);
    // Ready to Assign: +50 from January, −150 for the extra assigned in November.
    expect(after.readyToAssign).toBe(before.readyToAssign - 100_00);

    const list = await ok<
      { id: string; name: string; assigned: number; spent: number; transactionCount: number }[]
    >("GET", "/categories/archived");
    expect(list).toEqual([
      expect.objectContaining({
        id: xmas,
        name: "Wigilia 2026",
        groupName: "Wydarzenia",
        assigned: 1100_00,
        spent: 1100_00,
        transactionCount: 2,
        firstDate: "2026-11-10",
        lastDate: "2026-11-10",
      }),
    ]);
    expect((await call("POST", `/categories/${xmas}/archive`, { month: "2026-11" })).status).toBe(
      400,
    );

    const restored = await ok<CategoryGroupDto[]>("POST", `/categories/${xmas}/unarchive`);
    expect(restored.flatMap((g) => g.categories).find((c) => c.id === xmas)).toMatchObject({
      hidden: false,
      archivedAt: null,
    });
    expect(await ok("GET", "/categories/archived")).toEqual([]);
  });
});
