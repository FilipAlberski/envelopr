/**
 * Fills an empty Envelopr with a small fictional budget, using only its HTTP API.
 *
 *   node apps/api/scripts/seed-demo.ts http://localhost:3000
 *
 * The address must be the APP_URL of that instance. The script stops when the instance already
 * has a user, so it cannot add anything to a budget in use.
 */
import { randomBytes } from "node:crypto";
import type {
  AccountDto,
  BudgetDto,
  CategoryGroupDto,
  CreateAccountInput,
  CreateTransactionInput,
  InstanceStatusDto,
} from "@envelopr/shared";

const target = process.argv[2];
if (!target) {
  console.error("Usage: node apps/api/scripts/seed-demo.ts <APP_URL>");
  process.exit(1);
}
const origin = new URL(target).origin;
let cookie = "";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: {
      origin,
      cookie,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) cookie = cookies.map((value) => value.split(";")[0]).join("; ");
  return (text ? JSON.parse(text) : undefined) as T;
}

const { needsSetup } = await call<InstanceStatusDto>("GET", "/api/instance");
if (!needsSetup) {
  console.error(`${origin} already has users. Nothing was changed.`);
  process.exit(1);
}

const email = "demo@example.com";
const password = randomBytes(12).toString("base64url");
await call("POST", "/api/register", { name: "Demo", email, password });

const budget = await call<BudgetDto>("POST", "/api/budgets", {
  name: "Demo budget",
  currency: "PLN",
});
const base = `/api/budgets/${budget.id}`;

// Everything happens on the first day of this month, so nothing is dated in the future.
const month = new Date().toISOString().slice(0, 7);
const date = `${month}-01`;

const addAccount = (input: CreateAccountInput) =>
  call<AccountDto>("POST", `${base}/accounts`, { startingDate: date, ...input });
const checking = await addAccount({
  name: "Demo checking",
  type: "checking",
  startingBalance: 650_000,
});
const cash = await addAccount({ name: "Demo cash", type: "cash", startingBalance: 20_000 });

/** Category name → assigned this month, in minor units. */
const plan: Record<string, Record<string, number>> = {
  Bills: { Rent: 220_000, Electricity: 18_000 },
  Everyday: { Groceries: 120_000, Transport: 25_000 },
  Savings: { Holidays: 50_000 },
};
const categoryIds: Record<string, string> = {};
for (const [groupName, planned] of Object.entries(plan)) {
  let groups = await call<CategoryGroupDto[]>("POST", `${base}/category-groups`, {
    name: groupName,
  });
  const groupId = groups.find((group) => group.name === groupName)?.id;
  for (const name of Object.keys(planned)) {
    groups = await call<CategoryGroupDto[]>("POST", `${base}/categories`, { groupId, name });
    const created = groups
      .find((group) => group.id === groupId)
      ?.categories.find((category) => category.name === name);
    if (!created) throw new Error(`Category ${name} was not created`);
    categoryIds[name] = created.id;
  }
}

await call("PUT", `${base}/months/${month}/assignments`, {
  changes: Object.values(plan)
    .flatMap((planned) => Object.entries(planned))
    .map(([name, assigned]) => ({ categoryId: categoryIds[name], assigned, version: null })),
});

const spending: [account: string, payee: string, category: string, amount: number][] = [
  [checking.id, "Example Housing", "Rent", -220_000],
  [checking.id, "Example Energy", "Electricity", -16_450],
  [checking.id, "Example Market", "Groceries", -23_780],
  [cash.id, "Example Bakery", "Groceries", -1_890],
  [cash.id, "Example Transit", "Transport", -4_400],
];
for (const [accountId, payeeName, category, amount] of spending) {
  const input: CreateTransactionInput = {
    accountId,
    date,
    amount,
    payeeName,
    categoryId: categoryIds[category],
  };
  await call("POST", `${base}/transactions`, input);
}

console.log(`Demo budget created at ${origin}\nEmail:    ${email}\nPassword: ${password}`);
