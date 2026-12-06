/**
 * Randomised ledger test: runs long, seeded sequences of everyday operations through the
 * API (expenses, income, splits, transfers, edits, deletes, assignments, moving money,
 * clearing, reconciling, applying AI assistant proposals) and checks after every step that the money still adds up.
 *
 * A failure prints the seed and the operations so far; rerun one seed with
 * `LEDGER_SEED=<seed> pnpm --filter @envelopr/api exec vitest run test/invariants.test.ts`.
 */
import type {
  AccountDto,
  AssistantApplyResultDto,
  BudgetMonthDto,
  CategoryGroupDto,
  TransactionDto,
  TransactionPageDto,
} from "@envelopr/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

const SEEDS = process.env.LEDGER_SEED ? [Number(process.env.LEDGER_SEED)] : [1, 2, 3, 4, 5];
const STEPS = 60;
const VIEW_MONTH = "2026-11";
const MONTHS = ["2026-10", "2026-11", "2026-12"];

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

async function call<T>(method: string, path: string, payload?: unknown) {
  const res = await t.request({
    method: method as "GET",
    url: `/api/budgets/${budgetId}${path}`,
    cookie,
    payload: payload as object,
  });
  return { status: res.statusCode, body: (res.body ? res.json() : undefined) as T };
}

async function ok<T>(method: string, path: string, payload?: unknown): Promise<T> {
  const res = await call<T>(method, path, payload);
  if (res.status >= 300) {
    throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

/** Small deterministic PRNG (mulberry32), so every failure can be replayed. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = state;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => {
    const item = items[int(0, items.length - 1)];
    if (item === undefined) throw new Error("pick from an empty list");
    return item;
  };
  return { next, int, pick, chance: (p: number) => next() < p };
}

async function allTransactions(accountId?: string) {
  const items: TransactionDto[] = [];
  for (let offset = 0; ; offset += 500) {
    const query = new URLSearchParams({ limit: "500", offset: String(offset) });
    if (accountId) query.set("accountId", accountId);
    const page = await ok<TransactionPageDto>("GET", `/transactions?${query}`);
    items.push(...page.items);
    if (!page.hasMore) return items;
  }
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Everything that must hold whatever the user did. */
async function checkInvariants() {
  const accounts = await ok<AccountDto[]>("GET", "/accounts");
  const transactions = await allTransactions();
  const byId = new Map(transactions.map((tx) => [tx.id, tx]));

  for (const account of accounts) {
    const own = transactions.filter((tx) => tx.accountId === account.id);
    expect(account.balance, `${account.name}: balance = sum of its transactions`).toBe(
      sum(own.map((tx) => tx.amount)),
    );
    expect(account.balance, `${account.name}: balance = cleared + uncleared`).toBe(
      account.clearedBalance + account.unclearedBalance,
    );
    expect(account.clearedBalance, `${account.name}: cleared balance`).toBe(
      sum(own.filter((tx) => tx.cleared !== "uncleared").map((tx) => tx.amount)),
    );
  }

  for (const tx of transactions) {
    if (tx.subtransactions.length > 0) {
      expect(tx.categoryId, "split parent has no category").toBeNull();
      expect(sum(tx.subtransactions.map((sub) => sub.amount)), "split lines add up").toBe(
        tx.amount,
      );
    }
    if (tx.transferAccountId) {
      const mirror = tx.transferTransactionId ? byId.get(tx.transferTransactionId) : undefined;
      expect(mirror, "transfer has its mirrored row").toBeDefined();
      expect(mirror?.amount, "transfer sides cancel out").toBe(-tx.amount);
      expect(mirror?.accountId).toBe(tx.transferAccountId);
      expect(mirror?.transferTransactionId).toBe(tx.id);
      expect(mirror?.date).toBe(tx.date);
    }
  }

  // The envelope equation: on-budget cash = Ready to Assign + money in envelopes + money
  // already promised to future months.
  const month = await ok<BudgetMonthDto>("GET", `/months/${VIEW_MONTH}`);
  const cash = sum(accounts.filter((a) => a.onBudget).map((a) => a.balance));
  const envelopes = sum(Object.values(month.categories).map((c) => c.available));
  expect(cash, "cash = Ready to Assign + available + assigned in future").toBe(
    month.readyToAssign + envelopes + month.assignedInFuture,
  );
}

describe("ledger invariants under random everyday use", () => {
  for (const seed of SEEDS) {
    it(`keeps the money consistent (seed ${seed})`, { timeout: 120_000 }, async () => {
      const rng = random(seed);
      const log: string[] = [];

      const main = await ok<AccountDto>("POST", "/accounts", {
        type: "checking",
        name: "mBank",
        startingBalance: 500_000,
        startingDate: "2026-10-01",
      });
      const second = await ok<AccountDto>("POST", "/accounts", {
        type: "savings",
        name: "Oszczędności",
        startingBalance: 100_000,
        startingDate: "2026-10-01",
      });
      const tracking = await ok<AccountDto>("POST", "/accounts", {
        type: "checking",
        name: "Lokata",
        onBudget: false,
        startingBalance: 50_000,
        startingDate: "2026-10-01",
      });
      const cashAccounts = [main.id, second.id];
      for (const name of ["Rachunki", "Codzienne"]) {
        await ok("POST", "/category-groups", { name });
      }
      let groups = await ok<CategoryGroupDto[]>("GET", "/categories");
      const groupId = (name: string) => groups.find((g) => g.name === name)?.id;
      for (const [group, name] of [
        ["Rachunki", "Czynsz"],
        ["Rachunki", "Prąd"],
        ["Codzienne", "Jedzenie"],
        ["Codzienne", "Kot"],
      ] as const) {
        groups = await ok<CategoryGroupDto[]>("POST", "/categories", {
          groupId: groupId(group),
          name,
        });
      }
      const all = groups.flatMap((g) => g.categories);
      const inflow = all.find((c) => c.systemKind === "inflow")?.id;
      const categories = all.filter((c) => !c.systemKind).map((c) => c.id);
      if (!inflow) throw new Error("no Ready to Assign category");

      const date = () =>
        `2026-${rng.pick(["10", "11"])}-${String(rng.int(1, 28)).padStart(2, "0")}`;
      const amount = (max: number) => rng.int(1, max) * 100 + rng.int(0, 99);
      const cleared = () => rng.pick(["cleared", "uncleared"] as const);
      const editable = async (filter: (tx: TransactionDto) => boolean = () => true) =>
        (await allTransactions()).filter(
          (tx) => tx.cleared !== "reconciled" && tx.payeeId !== null && filter(tx),
        );

      const operations: Record<string, () => Promise<string | null>> = {
        async expense() {
          const body = {
            accountId: rng.pick(cashAccounts),
            date: date(),
            amount: -amount(400),
            payeeName: rng.pick(["Biedronka", "Żabka", "Orlen", "Zooplus"]),
            categoryId: rng.pick(categories),
            cleared: cleared(),
          };
          await ok("POST", "/transactions", body);
          return `expense ${JSON.stringify(body)}`;
        },
        async income() {
          const body = {
            accountId: rng.pick(cashAccounts),
            date: date(),
            amount: amount(3000),
            payeeName: "Pensja",
            categoryId: inflow,
            cleared: cleared(),
          };
          await ok("POST", "/transactions", body);
          return `income ${JSON.stringify(body)}`;
        },
        async split() {
          const [a, b] = [rng.pick(categories), rng.pick(categories)];
          const first = -amount(150);
          const secondLine = -amount(150);
          const body = {
            accountId: rng.pick(cashAccounts),
            date: date(),
            amount: first + secondLine,
            payeeName: "Allegro",
            subtransactions: [
              { categoryId: a, amount: first },
              { categoryId: b, amount: secondLine },
            ],
          };
          await ok("POST", "/transactions", body);
          return `split ${JSON.stringify(body)}`;
        },
        async transfer() {
          const toTracking = rng.chance(0.3);
          const [from, to] = toTracking
            ? [rng.pick(cashAccounts), tracking.id]
            : rng.chance(0.5)
              ? cashAccounts
              : [...cashAccounts].reverse();
          const body = {
            accountId: from,
            date: date(),
            amount: -amount(500),
            transferAccountId: to,
            categoryId: toTracking ? rng.pick(categories) : null,
          };
          await ok("POST", "/transactions", body);
          return `transfer ${JSON.stringify(body)}`;
        },
        async edit() {
          const candidates = await editable(
            (tx) => tx.subtransactions.length === 0 && tx.categoryId !== null,
          );
          if (candidates.length === 0) return null;
          const tx = rng.pick(candidates);
          const sign = tx.amount < 0 ? -1 : 1;
          const body = rng.chance(0.5)
            ? { amount: sign * amount(400) }
            : {
                date: date(),
                categoryId: tx.categoryId === inflow ? inflow : rng.pick(categories),
              };
          await ok("PATCH", `/transactions/${tx.id}`, body);
          return `edit ${tx.id} ${JSON.stringify(body)}`;
        },
        async editTransfer() {
          const candidates = (await allTransactions()).filter(
            (tx) =>
              tx.transferAccountId !== null &&
              tx.cleared !== "reconciled" &&
              cashAccounts.includes(tx.accountId),
          );
          const tx = candidates.length > 0 ? rng.pick(candidates) : undefined;
          if (!tx) return null;
          const mirror = (await allTransactions()).find((m) => m.id === tx.transferTransactionId);
          if (mirror?.cleared === "reconciled") return null;
          const body = { amount: (tx.amount < 0 ? -1 : 1) * amount(500), date: date() };
          await ok("PATCH", `/transactions/${tx.id}`, body);
          return `editTransfer ${tx.id} ${JSON.stringify(body)}`;
        },
        async remove() {
          const all = await allTransactions();
          const reconciled = new Set(
            all.filter((tx) => tx.cleared === "reconciled").map((tx) => tx.id),
          );
          const candidates = await editable(
            (tx) => !tx.transferTransactionId || !reconciled.has(tx.transferTransactionId),
          );
          if (candidates.length === 0) return null;
          const tx = rng.pick(candidates);
          await ok("DELETE", `/transactions/${tx.id}`);
          return `delete ${tx.id}`;
        },
        async assign() {
          const month = rng.pick(["2026-10", "2026-11", "2026-12"]);
          const current = await ok<BudgetMonthDto>("GET", `/months/${month}`);
          const categoryId = rng.pick(categories);
          const assigned = rng.chance(0.1) ? 0 : amount(800);
          const version = current.categories[categoryId]?.version ?? null;
          await ok("PATCH", `/months/${month}`, [{ categoryId, assigned, version }]);
          return `assign ${month} ${categoryId} ${assigned}`;
        },
        async move() {
          const current = await ok<BudgetMonthDto>("GET", `/months/${VIEW_MONTH}`);
          const from = rng.pick(categories);
          const to = rng.pick(categories.filter((id) => id !== from));
          const a = current.categories[from];
          const b = current.categories[to];
          if (!a || !b || a.available <= 0) return null;
          // Moving money never takes more than the source envelope holds.
          const moved = rng.int(1, a.available);
          await ok("PATCH", `/months/${VIEW_MONTH}`, [
            { categoryId: from, assigned: a.assigned - moved, version: a.version },
            { categoryId: to, assigned: b.assigned + moved, version: b.version },
          ]);
          return `move ${moved} ${from} → ${to}`;
        },
        /** An AI assistant proposal applied as one batch (transactions or assignments). */
        async assistant() {
          if (rng.chance(0.5)) {
            const transactions = Array.from({ length: rng.int(1, 3) }, () => ({
              accountId: rng.pick(cashAccounts),
              date: date(),
              amount: -amount(300),
              payeeName: "Lidl",
              categoryId: rng.pick(categories),
            }));
            await ok("POST", "/assistant/apply", {
              kind: "transactions",
              summary: "",
              transactions,
            });
            return `assistant transactions ${JSON.stringify(transactions)}`;
          }
          const month = rng.pick(["2026-10", "2026-11", "2026-12"]);
          const current = await ok<BudgetMonthDto>("GET", `/months/${month}`);
          const picked = [...new Set([rng.pick(categories), rng.pick(categories)])];
          const changes = picked.map((categoryId) => ({
            categoryId,
            assigned: rng.chance(0.2) ? 0 : amount(600),
            version: current.categories[categoryId]?.version ?? null,
          }));
          await ok("POST", "/assistant/apply", {
            kind: "assignments",
            summary: "",
            month,
            changes,
          });
          return `assistant assignments ${month} ${JSON.stringify(changes)}`;
        },
        /** An assistant budget plan: a new category, a renamed one, assignments in several months; sometimes undone. */
        async budgetPlan() {
          const groups = await ok<CategoryGroupDto[]>("GET", "/categories");
          const group = rng.pick(groups.filter((g) => !g.isSystem));
          if (!group) return null;
          const months = [...new Set([rng.pick(MONTHS), rng.pick(MONTHS)])];
          const assignments = [];
          for (const month of months) {
            const current = await ok<BudgetMonthDto>("GET", `/months/${month}`);
            const categoryId = rng.pick(categories);
            const row = current.categories[categoryId];
            assignments.push(
              { month, categoryRef: "new", assigned: amount(400), before: 0, version: null },
              {
                month,
                categoryId,
                assigned: rng.chance(0.3) ? 0 : amount(600),
                before: row?.assigned ?? 0,
                version: row?.version ?? null,
              },
            );
          }
          const renamed = rng.pick(categories);
          const result = await ok<AssistantApplyResultDto>("POST", "/assistant/apply", {
            kind: "budget",
            summary: "",
            newGroups: [],
            newCategories: [{ ref: "new", name: `Plan ${rng.int(1, 9999)}`, groupId: group.id }],
            categoryChanges: [{ categoryId: renamed, name: `Renamed ${rng.int(1, 9999)}` }],
            groupChanges: [],
            assignments,
          });
          const undone = rng.chance(0.5);
          if (undone) await ok("POST", "/assistant/undo", result.undo);
          return `assistant plan ${JSON.stringify(assignments)}${undone ? " (undone)" : ""}`;
        },
        async clear() {
          const candidates = await editable();
          if (candidates.length === 0) return null;
          const ids = [...new Set(candidates.filter(() => rng.chance(0.3)).map((tx) => tx.id))];
          if (ids.length === 0) return null;
          const status = rng.pick(["cleared", "uncleared"] as const);
          await ok("POST", "/transactions/bulk-cleared", {
            ids: ids.slice(0, 100),
            cleared: status,
          });
          return `bulk-cleared ${status} ×${ids.length}`;
        },
        async reconcile() {
          const accountId = rng.pick(cashAccounts);
          const account = await ok<AccountDto>("GET", `/accounts/${accountId}`);
          const uncleared = (await allTransactions(accountId)).filter(
            (tx) => tx.cleared === "uncleared",
          );
          const ticked = uncleared.filter(() => rng.chance(0.5));
          const atBank = account.clearedBalance + sum(ticked.map((tx) => tx.amount));
          const balance = rng.chance(0.6) ? atBank : atBank + rng.int(-5_000, 5_000);
          await ok("POST", `/accounts/${accountId}/reconcile`, {
            balance,
            // Inside the checked period: an adjustment dated after VIEW_MONTH would be future
            // income that VIEW_MONTH's Ready to Assign rightly ignores.
            date: date(),
            clearTransactionIds: ticked.map((tx) => tx.id),
          });
          return `reconcile ${accountId} balance=${balance} cleared×${ticked.length}`;
        },
      };

      const weighted = [
        ...Array(6).fill("expense"),
        ...Array(2).fill("income"),
        "split",
        ...Array(2).fill("transfer"),
        ...Array(2).fill("edit"),
        "editTransfer",
        ...Array(2).fill("remove"),
        ...Array(3).fill("assign"),
        "move",
        "clear",
        "reconcile",
        "assistant",
        "budgetPlan",
      ] as const;

      try {
        await checkInvariants();
        for (let step = 0; step < STEPS; step++) {
          const name = rng.pick(weighted);
          const operation = operations[name];
          if (!operation) throw new Error(`unknown operation ${name}`);
          const done = await operation();
          if (done) log.push(`${step}: ${done}`);
          await checkInvariants();
        }
      } catch (error) {
        throw new Error(
          `seed ${seed} failed after:\n${log.slice(-15).join("\n")}\n\n${String(error)}`,
          { cause: error },
        );
      }
    });
  }
});
