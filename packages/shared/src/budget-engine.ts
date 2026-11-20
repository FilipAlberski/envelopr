export interface BudgetMonthEntry {
  month: string;
  categoryId: string;
  assigned: number;
  /** Activity that changes budget cash, including payments of existing card debt. */
  activity: number;
  /** Purchases and refunds that change debt, indexed by card payment category. */
  creditActivity?: ReadonlyMap<string, number>;
}

interface CategoryBalance {
  assigned: number;
  activity: number;
  available: number;
}

interface CreditSpending {
  funded: number;
  unfunded: number;
}

export function calculateBudgetMonth(month: string, inflowId: string, entries: BudgetMonthEntry[]) {
  const periods = new Map<string, BudgetMonthEntry[]>();
  /** Net money each future month needs from earlier months: assignments minus its own income. */
  const futureClaims = new Map<string, number>();
  for (const entry of entries) {
    if (entry.month > month) {
      const claim = entry.categoryId === inflowId ? -entry.activity : entry.assigned;
      futureClaims.set(entry.month, (futureClaims.get(entry.month) ?? 0) + claim);
      continue;
    }
    const period = periods.get(entry.month) ?? [];
    period.push(entry);
    periods.set(entry.month, period);
  }
  if (!periods.has(month)) periods.set(month, []);

  // Future months may take money from this month when their own income does not cover their
  // assignments. Money a future month releases (negative assignments, income) only becomes
  // assignable in that month, so it never raises Ready to Assign now.
  let assignedInFuture = 0;
  let cumulative = 0;
  for (const period of [...futureClaims.keys()].sort()) {
    cumulative += futureClaims.get(period) ?? 0;
    assignedInFuture = Math.max(assignedInFuture, cumulative);
  }

  const carry = new Map<string, number>();
  const spending = new Map<string, Map<string, CreditSpending>>();
  let readyToAssign = 0;
  let categories: Record<string, CategoryBalance> = {};
  for (const period of [...periods.keys()].sort()) {
    const balances = new Map<string, CategoryBalance>();
    const paymentChanges = new Map<string, number>();
    let overspending = 0;
    for (const entry of periods.get(period) ?? []) {
      const { categoryId, assigned, activity, creditActivity } = entry;
      if (categoryId === inflowId) {
        readyToAssign += activity;
        continue;
      }
      readyToAssign -= assigned;
      const balance = {
        assigned,
        activity,
        available: (carry.get(categoryId) ?? 0) + assigned + activity,
      };
      if (creditActivity?.size) {
        const history = spending.get(categoryId) ?? new Map<string, CreditSpending>();
        spending.set(categoryId, history);

        // Apply refunds first so they can free up cash for the month's other purchases.
        for (const [paymentId, amount] of creditActivity) {
          if (amount <= 0) continue;
          balance.activity += amount;
          const debt = history.get(paymentId);
          if (!debt) continue;
          const unfunded = Math.min(debt.unfunded, amount);
          debt.unfunded -= unfunded;
          const funded = Math.min(debt.funded, amount - unfunded);
          debt.funded -= funded;
          balance.available += funded;
          paymentChanges.set(paymentId, (paymentChanges.get(paymentId) ?? 0) - funded);
        }

        const cashOverspending = Math.min(0, balance.available);
        // Cash expenses have priority over card purchases in a partially funded category.
        for (const [paymentId, amount] of creditActivity) {
          if (amount >= 0) continue;
          const funded = Math.min(-amount, Math.max(balance.available, 0));
          const debt = history.get(paymentId) ?? { funded: 0, unfunded: 0 };
          debt.funded += funded;
          debt.unfunded += -amount - funded;
          history.set(paymentId, debt);
          balance.activity += amount;
          balance.available += amount;
          paymentChanges.set(paymentId, (paymentChanges.get(paymentId) ?? 0) + funded);
        }
        overspending += cashOverspending;
      } else {
        // Payment reserves can receive funding from categories later in this period.
        overspending += Math.min(0, balance.available);
      }
      balances.set(categoryId, balance);
    }

    for (const [id, amount] of paymentChanges) {
      const balance = balances.get(id) ?? {
        assigned: 0,
        activity: 0,
        available: carry.get(id) ?? 0,
      };
      const previousOverspending = Math.min(0, balance.available);
      balance.activity += amount;
      balance.available += amount;
      overspending += Math.min(0, balance.available) - previousOverspending;
      balances.set(id, balance);
    }
    if (period === month) {
      categories = Object.fromEntries(balances);
      for (const [id, available] of carry) {
        categories[id] ??= { assigned: 0, activity: 0, available };
      }
    } else {
      readyToAssign += overspending;
      for (const [id, balance] of balances) {
        carry.set(id, Math.max(0, balance.available));
      }
    }
  }
  return { readyToAssign: readyToAssign - assignedInFuture, assignedInFuture, categories };
}
