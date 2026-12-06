import {
  type AccountDto,
  type AssistantProposal,
  assistantProposalSchema,
  type BudgetMonthDto,
  type BudgetReportsDto,
  type CategoryGroupDto,
  type CreateTransactionInput,
  createTransactionSchema,
  currencyDecimals,
  isIsoDate,
  isMonth,
  type PayeeDto,
  parseMoney,
  type ScheduleDto,
  TRANSACTION_SHAPE_MESSAGES,
  type TransactionPageDto,
  transactionShapeErrors,
} from "@envelopr/shared";
import { z } from "zod";
import type { ToolSpec } from "./providers.ts";

/** A tool failure the model should see and recover from (bad id, invalid amount, …). */
export class ToolError extends Error {
  override name = "ToolError";
}

export interface ToolContext {
  currency: string;
  today: string;
  /** The month the person is looking at. */
  month: string;
  canEdit: boolean;
  /** Calls the budget's own API as the current user (same guards, validation and audit). */
  call<T>(method: "GET", path: string): Promise<T>;
  /** Shows a proposal card to the person; returns its id. */
  propose(proposal: AssistantProposal): string;
}

/** Minor units → plain decimal string ("-87.40"), so the model never handles grosze. */
export function toDecimal(minor: number, currency: string): string {
  const digits = currencyDecimals(currency);
  const abs = Math.abs(minor);
  const unit = 10 ** digits;
  const whole = Math.floor(abs / unit);
  const frac = digits > 0 ? `.${String(abs % unit).padStart(digits, "0")}` : "";
  return `${minor < 0 ? "-" : ""}${whole}${frac}`;
}

function amount(value: string, currency: string, field: string): number {
  try {
    return parseMoney(value, currency);
  } catch {
    throw new ToolError(`${field}: "${value}" is not a valid amount. Use e.g. "-87.40".`);
  }
}

const monthField = z
  .string()
  .refine(isMonth, "Use YYYY-MM")
  .describe("Budget month, YYYY-MM. Defaults to the month the user is looking at.");
/** Ids are checked against the budget's data, so the schema stays short for the model. */
const idField = z.string().min(1).max(64);
const dateField = z.string().refine(isIsoDate, "Use YYYY-MM-DD");
const amountField = z
  .string()
  .min(1)
  .max(40)
  .describe('Decimal amount as text, e.g. "-87.40". Negative = money out, positive = money in.');

interface ToolDefinition<S extends z.ZodType> {
  name: string;
  description: string;
  input: S;
  /** Only offered to people who can change the budget. */
  write?: boolean;
  run(input: z.infer<S>, ctx: ToolContext, data: BudgetData): Promise<unknown>;
}

function tool<S extends z.ZodType>(definition: ToolDefinition<S>) {
  return definition as unknown as ToolDefinition<z.ZodType>;
}

/** Accounts, categories and payees, loaded once per conversation turn. */
class BudgetData {
  #cache = new Map<string, Promise<unknown>>();
  readonly #ctx: ToolContext;
  constructor(ctx: ToolContext) {
    this.#ctx = ctx;
  }

  #get<T>(path: string): Promise<T> {
    let value = this.#cache.get(path);
    if (!value) {
      value = this.#ctx.call<T>("GET", path);
      this.#cache.set(path, value);
    }
    return value as Promise<T>;
  }

  accounts = () => this.#get<AccountDto[]>("/accounts");
  groups = () => this.#get<CategoryGroupDto[]>("/categories");
  payees = () => this.#get<PayeeDto[]>("/payees");

  async names() {
    const [accounts, groups, payees] = await Promise.all([
      this.accounts(),
      this.groups(),
      this.payees(),
    ]);
    const categories = groups.flatMap((g) => g.categories);
    return {
      accounts: new Map(accounts.map((a) => [a.id, a])),
      categories: new Map(categories.map((c) => [c.id, c])),
      payees: new Map(payees.map((p) => [p.id, p])),
    };
  }
}

const tools = [
  tool({
    name: "get_budget_overview",
    description:
      "Accounts with balances, Ready to Assign, and every category with assigned, activity and " +
      "available for one month. Start here: it also gives the ids needed by other tools.",
    input: z.object({ month: monthField.optional() }),
    async run({ month }, ctx, data) {
      const period = month ?? ctx.month;
      const [accounts, groups, budgetMonth] = await Promise.all([
        data.accounts(),
        data.groups(),
        ctx.call<BudgetMonthDto>("GET", `/months/${period}`),
      ]);
      const money = (minor: number) => toDecimal(minor, ctx.currency);
      const inflow = groups.flatMap((g) => g.categories).find((c) => c.systemKind === "inflow");
      return {
        month: period,
        currency: ctx.currency,
        readyToAssign: money(budgetMonth.readyToAssign),
        readyToAssignCategoryId: inflow?.id ?? null,
        accounts: accounts
          .filter((a) => !a.closed)
          .map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            onBudget: a.onBudget,
            balance: money(a.balance),
          })),
        categoryGroups: groups
          .filter((g) => !g.isSystem)
          .map((g) => ({
            id: g.id,
            name: g.name,
            ...(g.hidden ? { hidden: true } : {}),
            // Archived categories are finished events: not part of the budget any more.
            categories: g.categories
              .filter((c) => !c.archivedAt)
              .map((c) => {
                const row = budgetMonth.categories[c.id];
                return {
                  id: c.id,
                  name: c.name,
                  ...(c.hidden ? { hidden: true } : {}),
                  ...(c.paymentAccountId ? { creditCardPayment: true } : {}),
                  assigned: money(row?.assigned ?? 0),
                  activity: money(row?.activity ?? 0),
                  available: money(row?.available ?? 0),
                  ...(c.monthlyGoal ? { monthlyGoal: money(c.monthlyGoal) } : {}),
                  ...(c.goalTarget && c.goalMonth
                    ? { goalTarget: money(c.goalTarget), goalMonth: c.goalMonth }
                    : {}),
                  ...(row?.goal ? { goalThisMonth: money(row.goal) } : {}),
                };
              }),
          })),
        // Finished events, out of the budget; categoryChanges with restore brings one back.
        archivedCategories: groups.flatMap((g) =>
          g.categories
            .filter((c) => c.archivedAt)
            .map((c) => ({ id: c.id, name: c.name, group: g.name })),
        ),
      };
    },
  }),

  tool({
    name: "find_transactions",
    description:
      "Search transactions, newest first. Filter by date range, account, category " +
      "(includes split lines) or text in the payee name / memo.",
    input: z.object({
      from: dateField.optional().describe("First date, YYYY-MM-DD"),
      to: dateField.optional().describe("Last date, YYYY-MM-DD"),
      accountId: idField.optional(),
      categoryId: idField.optional(),
      search: z.string().max(100).optional().describe("Text in payee name or memo"),
      limit: z.number().int().min(1).max(100).optional().describe("Default 50"),
    }),
    async run(input, ctx, data) {
      const query = new URLSearchParams({ limit: String(input.limit ?? 50) });
      if (input.from) query.set("from", input.from);
      if (input.to) query.set("to", input.to);
      if (input.accountId) query.set("accountId", input.accountId);
      if (input.categoryId) query.set("categoryId", input.categoryId);
      if (input.search) query.set("q", input.search);
      const [page, names] = await Promise.all([
        ctx.call<TransactionPageDto>("GET", `/transactions?${query}`),
        data.names(),
      ]);
      const money = (minor: number) => toDecimal(minor, ctx.currency);
      const category = (id: string | null) =>
        id ? (names.categories.get(id)?.name ?? null) : null;
      return {
        hasMore: page.hasMore,
        transactions: page.items.map((t) => ({
          id: t.id,
          date: t.date,
          amount: money(t.amount),
          account: names.accounts.get(t.accountId)?.name ?? null,
          payee: t.payeeId ? (names.payees.get(t.payeeId)?.name ?? null) : null,
          ...(t.transferAccountId
            ? { transferWith: names.accounts.get(t.transferAccountId)?.name ?? null }
            : {}),
          category: category(t.categoryId),
          ...(t.subtransactions.length > 0
            ? {
                splits: t.subtransactions.map((s) => ({
                  category: category(s.categoryId),
                  amount: money(s.amount),
                })),
              }
            : {}),
          ...(t.memo ? { memo: t.memo } : {}),
          cleared: t.cleared,
          addedBy: t.createdBy?.name ?? null,
        })),
      };
    },
  }),

  tool({
    name: "get_spending_report",
    description:
      "Spending per category over a period ending with a month, plus income, expenses and net " +
      "worth per month. Use it for totals and comparisons instead of adding up transactions.",
    input: z.object({
      month: monthField.optional().describe("Last month of the period, YYYY-MM"),
      months: z.number().int().min(1).max(24).optional().describe("Length in months, default 3"),
    }),
    async run({ month, months }, ctx) {
      const last = month ?? ctx.month;
      const count = months ?? 3;
      const report = await ctx.call<BudgetReportsDto>(
        "GET",
        `/reports?month=${last}&months=${count}`,
      );
      const money = (minor: number) => toDecimal(minor, ctx.currency);
      return {
        period: { lastMonth: last, months: count },
        spendingByCategory: report.spending.map((s) => ({
          categoryId: s.categoryId,
          category: s.name,
          spent: money(s.amount),
        })),
        months: report.months.map((m) => ({
          month: m.month,
          income: money(m.income),
          expense: money(m.expense),
          netWorth: money(m.netWorth),
        })),
      };
    },
  }),

  tool({
    name: "list_payees",
    description:
      "Known payees with the category last used for each — use it to pick the category of a " +
      "new transaction.",
    input: z.object({ search: z.string().max(100).optional() }),
    async run({ search }, _ctx, data) {
      const names = await data.names();
      const needle = search?.toLocaleLowerCase();
      return [...names.payees.values()]
        .filter((p) => !p.systemKind)
        .filter((p) => !needle || p.name.toLocaleLowerCase().includes(needle))
        .slice(0, 200)
        .map((p) => ({
          name: p.name,
          lastCategoryId: p.lastCategoryId,
          lastCategory: p.lastCategoryId ? names.categories.get(p.lastCategoryId)?.name : null,
        }));
    },
  }),

  tool({
    name: "list_scheduled_transactions",
    description: "Recurring transactions (bills, salary) with their next date.",
    input: z.object({}),
    async run(_input, ctx, data) {
      const [schedules, names] = await Promise.all([
        ctx.call<ScheduleDto[]>("GET", "/schedules"),
        data.names(),
      ]);
      return schedules.map((s) => ({
        payee: s.payeeName,
        amount: toDecimal(s.amount, ctx.currency),
        interval: s.interval,
        nextDate: s.nextDate,
        enabled: s.enabled,
        account: names.accounts.get(s.accountId)?.name ?? null,
        category: s.categoryId ? (names.categories.get(s.categoryId)?.name ?? null) : null,
        ...(s.memo ? { memo: s.memo } : {}),
      }));
    },
  }),

  tool({
    name: "propose_transactions",
    write: true,
    description:
      "Propose new transactions (expenses, income, transfers, splits). Nothing is saved: the " +
      "user sees a card and applies it with one click. Use ids from get_budget_overview. " +
      "For income use the Ready to Assign category.",
    input: z.object({
      summary: z.string().max(300).describe("One short sentence shown on the card"),
      transactions: z
        .array(
          z.object({
            accountId: idField,
            date: dateField.optional().describe("YYYY-MM-DD, default today"),
            amount: amountField,
            payee: z.string().max(100).optional().describe("Payee name (new names are created)"),
            categoryId: idField.optional().describe("Omit for splits and on-budget transfers"),
            transferAccountId: z
              .uuid()
              .optional()
              .describe("For a transfer: the other account (amount is from accountId's side)"),
            memo: z.string().max(500).optional(),
            splits: z
              .array(
                z.object({
                  categoryId: idField,
                  amount: amountField,
                  memo: z.string().max(500).optional(),
                }),
              )
              .optional()
              .describe("At least 2 lines that add up to amount"),
          }),
        )
        .min(1)
        .max(50),
    }),
    async run({ summary, transactions }, ctx, data) {
      const names = await data.names();
      const proposed: CreateTransactionInput[] = transactions.map((t, index) => {
        const where = `transactions[${index}]`;
        const account = names.accounts.get(t.accountId);
        if (!account || account.closed) throw new ToolError(`${where}: unknown or closed account`);
        if (t.transferAccountId) {
          const target = names.accounts.get(t.transferAccountId);
          if (!target || target.closed || target.id === account.id) {
            throw new ToolError(`${where}: invalid transferAccountId`);
          }
        }
        const categoryIds = [t.categoryId, ...(t.splits ?? []).map((s) => s.categoryId)];
        for (const id of categoryIds) {
          if (id && (!names.categories.has(id) || names.categories.get(id)?.paymentAccountId)) {
            throw new ToolError(`${where}: unknown category ${id}`);
          }
        }
        const input: CreateTransactionInput = {
          accountId: t.accountId,
          date: t.date ?? ctx.today,
          amount: amount(t.amount, ctx.currency, `${where}.amount`),
          payeeName: t.transferAccountId ? null : t.payee?.trim() || null,
          categoryId: t.categoryId ?? null,
          transferAccountId: t.transferAccountId ?? null,
          memo: t.memo?.trim() || null,
          subtransactions: (t.splits ?? []).map((s, i) => ({
            categoryId: s.categoryId,
            amount: amount(s.amount, ctx.currency, `${where}.splits[${i}].amount`),
            memo: s.memo?.trim() || null,
          })),
        };
        const [shapeError] = transactionShapeErrors(input);
        if (shapeError) throw new ToolError(`${where}: ${TRANSACTION_SHAPE_MESSAGES[shapeError]}`);
        if (!account.onBudget && input.categoryId && !input.transferAccountId) {
          throw new ToolError(`${where}: tracking accounts have no categories`);
        }
        return createTransactionSchema.parse(input);
      });
      const proposal = assistantProposalSchema.parse({
        kind: "transactions",
        summary,
        transactions: proposed,
      });
      return { proposalId: ctx.propose(proposal), status: "shown to the user, not saved yet" };
    },
  }),

  tool({
    name: "propose_assignments",
    write: true,
    description:
      "Propose changing how much is assigned to categories in a month (budgeting, moving money " +
      "between categories, covering overspending). Give either the new total or the change. " +
      "Nothing is saved until the user applies the card.",
    input: z.object({
      summary: z.string().max(300).describe("One short sentence shown on the card"),
      month: monthField.optional(),
      changes: z
        .array(
          z.object({
            categoryId: idField,
            assigned: amountField.optional().describe("New assigned total for the month"),
            add: amountField
              .optional()
              .describe('Change to the assigned amount, e.g. "-80" to take money out'),
          }),
        )
        .min(1)
        .max(100),
    }),
    async run({ summary, month, changes }, ctx, data) {
      const period = month ?? ctx.month;
      const [names, budgetMonth] = await Promise.all([
        data.names(),
        ctx.call<BudgetMonthDto>("GET", `/months/${period}`),
      ]);
      let delta = 0;
      const rows = changes.map((change, index) => {
        const where = `changes[${index}]`;
        const category = names.categories.get(change.categoryId);
        if (!category || category.systemKind) {
          throw new ToolError(`${where}: unknown category (Ready to Assign can't be assigned)`);
        }
        if ((change.assigned === undefined) === (change.add === undefined)) {
          throw new ToolError(`${where}: give exactly one of "assigned" or "add"`);
        }
        const current = budgetMonth.categories[change.categoryId];
        const before = current?.assigned ?? 0;
        const after =
          change.assigned !== undefined
            ? amount(change.assigned, ctx.currency, `${where}.assigned`)
            : before + amount(change.add ?? "0", ctx.currency, `${where}.add`);
        delta += after - before;
        return {
          categoryId: change.categoryId,
          assigned: after,
          version: current?.version ?? null,
          preview: {
            category: category.name,
            assigned: `${toDecimal(before, ctx.currency)} → ${toDecimal(after, ctx.currency)}`,
            availableAfter: toDecimal((current?.available ?? 0) + after - before, ctx.currency),
          },
        };
      });
      const proposal = assistantProposalSchema.parse({
        kind: "assignments",
        summary,
        month: period,
        changes: rows.map(({ preview: _, ...row }) => row),
      });
      return {
        proposalId: ctx.propose(proposal),
        status: "shown to the user, not saved yet",
        changes: rows.map((row) => row.preview),
        readyToAssignAfter: toDecimal(budgetMonth.readyToAssign - delta, ctx.currency),
      };
    },
  }),

  tool({
    name: "propose_budget_changes",
    write: true,
    description:
      "Propose setting up or reorganising the budget in one card: new category groups and " +
      "categories, renaming, moving between groups, hiding/showing, goals (monthly, or a total " +
      "by a month), finishing (archiving) or restoring event categories, and assigned " +
      "amounts in one or more months (e.g. saving for a goal over several months). New groups " +
      'and categories get a short ref (e.g. "g1", "c1") that later entries use instead of ' +
      "an id. Categories are never deleted: hide them instead. Nothing is saved until the user " +
      "applies the card; they can undo it.",
    input: z.object({
      summary: z.string().max(300).describe("One short sentence shown on the card"),
      newGroups: z
        .array(z.object({ ref: z.string().min(1).max(40), name: z.string().min(1).max(100) }))
        .max(20)
        .optional(),
      newCategories: z
        .array(
          z.object({
            ref: z.string().min(1).max(40),
            name: z.string().min(1).max(100),
            groupId: idField.optional().describe("An existing group"),
            groupRef: z.string().max(40).optional().describe("Or a group from newGroups"),
            monthlyGoal: amountField
              .optional()
              .describe('How much to assign every month, e.g. "350"'),
            goalTarget: amountField
              .optional()
              .describe('Instead of monthlyGoal: total needed by goalMonth, e.g. "1500"'),
            goalMonth: monthField.optional().describe("The month goalTarget is needed by"),
          }),
        )
        .max(60)
        .optional(),
      categoryChanges: z
        .array(
          z.object({
            categoryId: idField,
            name: z.string().min(1).max(100).optional(),
            groupId: idField.optional().describe("Move to an existing group"),
            groupRef: z.string().max(40).optional().describe("Or to a group from newGroups"),
            hidden: z.boolean().optional(),
            monthlyGoal: amountField
              .nullable()
              .optional()
              .describe('New monthly goal, e.g. "350"; null removes it'),
            goalTarget: amountField
              .nullable()
              .optional()
              .describe(
                'Instead of monthlyGoal: total needed by goalMonth, e.g. "1500"; null (with goalMonth null) removes it',
              ),
            goalMonth: monthField.nullable().optional(),
            archive: z
              .boolean()
              .optional()
              .describe(
                "true: finish an event or one-off category (e.g. after Christmas): it leaves the " +
                  "budget, stays in reports. Its money left this month goes to leftoverTo or " +
                  "Ready to Assign; later months' assignments go back to Ready to Assign. false: " +
                  "restore an archived category (ids in get_budget_overview.archivedCategories).",
              ),
            leftoverTo: idField
              .nullable()
              .optional()
              .describe(
                "With archive: true, a category for the leftover; omit for Ready to Assign",
              ),
          }),
        )
        .max(100)
        .optional(),
      groupChanges: z
        .array(
          z.object({
            groupId: idField,
            name: z.string().min(1).max(100).optional(),
            hidden: z.boolean().optional(),
          }),
        )
        .max(30)
        .optional(),
      assignments: z
        .array(
          z.object({
            categoryId: idField.optional(),
            categoryRef: z.string().max(40).optional().describe("A category from newCategories"),
            month: monthField.optional(),
            assigned: amountField.optional().describe("New assigned total for the month"),
            add: amountField.optional().describe('Change to the assigned amount, e.g. "-80"'),
          }),
        )
        .max(300)
        .optional(),
    }),
    async run(input, ctx, data) {
      const groups = await data.groups();
      const money = (minor: number) => toDecimal(minor, ctx.currency);
      const allCategories = groups.flatMap((g) => g.categories);
      const categoryById = new Map(allCategories.map((c) => [c.id, c]));
      const groupById = new Map(groups.map((g) => [g.id, g]));
      const newGroups = input.newGroups ?? [];
      const newCategories = input.newCategories ?? [];
      const newGroupName = new Map(newGroups.map((g) => [g.ref, g.name]));
      const newCategoryName = new Map(newCategories.map((c) => [c.ref, c.name]));
      const goal = (value: string | null | undefined, where: string) => {
        if (value === undefined || value === null) return value;
        const minor = amount(value, ctx.currency, where);
        if (minor <= 0) throw new ToolError(`${where}: a goal must be greater than zero`);
        return minor;
      };
      const checkGroup = (
        groupId: string | undefined,
        groupRef: string | undefined,
        where: string,
      ) => {
        if (groupRef !== undefined) {
          if (!newGroupName.has(groupRef)) throw new ToolError(`${where}: unknown groupRef`);
          return newGroupName.get(groupRef) ?? "";
        }
        const group = groupId ? groupById.get(groupId) : undefined;
        if (!group || group.isSystem) throw new ToolError(`${where}: unknown group id`);
        return group.name;
      };
      /** A goal "total by a month": both fields or neither; null + null removes it. */
      const datedGoal = (
        target: string | null | undefined,
        month: string | null | undefined,
        where: string,
      ) => {
        if (target === undefined && month === undefined) return undefined;
        if (target === null && month === null) return { goalTarget: null, goalMonth: null };
        if (!target || !month) {
          throw new ToolError(`${where}: give goalTarget and goalMonth together`);
        }
        if (month < ctx.month) throw new ToolError(`${where}: goalMonth is in the past`);
        const minor = goal(target, `${where}.goalTarget`) ?? 0;
        return { goalTarget: minor, goalMonth: month };
      };
      const current = await ctx.call<BudgetMonthDto>("GET", `/months/${ctx.month}`);
      const preview: string[] = [];

      for (const group of newGroups) {
        const taken = groups.some((g) => g.name.toLowerCase() === group.name.toLowerCase());
        if (taken) throw new ToolError(`A group named "${group.name}" already exists: use its id`);
        preview.push(`new group "${group.name}"`);
      }
      const categories = newCategories.map((category, index) => {
        const where = `newCategories[${index}]`;
        const groupName = checkGroup(category.groupId, category.groupRef, where);
        const duplicate = allCategories.some(
          (c) =>
            c.name.toLowerCase() === category.name.toLowerCase() && c.groupId === category.groupId,
        );
        if (duplicate) {
          throw new ToolError(
            `${where}: "${category.name}" already exists in that group: use its id`,
          );
        }
        const monthlyGoal = goal(category.monthlyGoal, `${where}.monthlyGoal`);
        const dated = datedGoal(category.goalTarget, category.goalMonth, where);
        preview.push(
          `new category "${category.name}" in "${groupName}"` +
            (monthlyGoal ? `, goal ${money(monthlyGoal)}/month` : "") +
            (dated?.goalTarget ? `, goal ${money(dated.goalTarget)} by ${dated.goalMonth}` : ""),
        );
        return { ...category, monthlyGoal, ...dated };
      });
      const categoryChanges = (input.categoryChanges ?? []).map((change, index) => {
        const where = `categoryChanges[${index}]`;
        const category = categoryById.get(change.categoryId);
        if (!category || category.systemKind || category.paymentAccountId) {
          throw new ToolError(`${where}: unknown category, or one that can't be changed`);
        }
        if (change.groupId !== undefined || change.groupRef !== undefined) {
          checkGroup(change.groupId, change.groupRef, where);
        }
        const monthlyGoal = goal(change.monthlyGoal, `${where}.monthlyGoal`);
        const dated = datedGoal(change.goalTarget, change.goalMonth, where);
        const { archive, leftoverTo, ...rest } = change;
        const details: string[] = [];
        if (dated?.goalTarget)
          details.push(`goal ${money(dated.goalTarget)} by ${dated.goalMonth}`);
        let archiveChange: { month: string; moveTo: string | null; leftover: number } | undefined;
        let restore: true | undefined;
        if (archive === true) {
          if (category.archivedAt) throw new ToolError(`${where}: already archived`);
          const row = current.categories[category.id];
          const leftover = row?.available ?? 0;
          if (leftover < 0) {
            throw new ToolError(
              `${where}: "${category.name}" is overspent by ${money(-leftover)}. Cover it first ` +
                "(propose_assignments), then archive.",
            );
          }
          let moveTo: string | null = null;
          if (leftoverTo) {
            const target = categoryById.get(leftoverTo);
            if (
              !target ||
              target.systemKind ||
              target.paymentAccountId ||
              target.archivedAt ||
              target.id === category.id
            ) {
              throw new ToolError(`${where}: leftoverTo must be another regular category`);
            }
            moveTo = target.id;
          }
          archiveChange = { month: ctx.month, moveTo, leftover };
          details.push(
            `archive, leftover ${money(leftover)} → ` +
              (moveTo ? `"${categoryById.get(moveTo)?.name}"` : "Ready to Assign"),
          );
        } else if (archive === false) {
          if (!category.archivedAt) throw new ToolError(`${where}: not archived`);
          restore = true;
          details.push("restore from archive");
        } else if (leftoverTo !== undefined) {
          throw new ToolError(`${where}: leftoverTo only goes with archive: true`);
        }
        preview.push(`change "${category.name}"${details.length ? `: ${details.join(", ")}` : ""}`);
        return {
          ...rest,
          monthlyGoal,
          ...dated,
          ...(archiveChange ? { archive: archiveChange } : {}),
          ...(restore ? { restore } : {}),
        };
      });
      for (const [index, change] of (input.groupChanges ?? []).entries()) {
        const group = groupById.get(change.groupId);
        if (!group || group.isSystem) throw new ToolError(`groupChanges[${index}]: unknown group`);
        preview.push(`change group "${group.name}"`);
      }

      // Assigned amounts, checked against each month's current numbers.
      const months = [...new Set((input.assignments ?? []).map((row) => row.month ?? ctx.month))];
      const monthData = new Map(
        await Promise.all(
          months.map(
            async (m) => [m, await ctx.call<BudgetMonthDto>("GET", `/months/${m}`)] as const,
          ),
        ),
      );
      const delta = new Map<string, number>();
      const assignments = (input.assignments ?? []).map((row, index) => {
        const where = `assignments[${index}]`;
        const month = row.month ?? ctx.month;
        if ((row.categoryId === undefined) === (row.categoryRef === undefined)) {
          throw new ToolError(`${where}: give exactly one of categoryId or categoryRef`);
        }
        if ((row.assigned === undefined) === (row.add === undefined)) {
          throw new ToolError(`${where}: give exactly one of "assigned" or "add"`);
        }
        let name: string;
        if (row.categoryRef !== undefined) {
          name = newCategoryName.get(row.categoryRef) ?? "";
          if (!newCategoryName.has(row.categoryRef)) {
            throw new ToolError(`${where}: unknown categoryRef`);
          }
        } else {
          const category = categoryById.get(row.categoryId ?? "");
          if (!category || category.systemKind) {
            throw new ToolError(`${where}: unknown category (Ready to Assign can't be assigned)`);
          }
          name = category.name;
        }
        const current = row.categoryId
          ? monthData.get(month)?.categories[row.categoryId]
          : undefined;
        const before = current?.assigned ?? 0;
        const after =
          row.assigned !== undefined
            ? amount(row.assigned, ctx.currency, `${where}.assigned`)
            : before + amount(row.add ?? "0", ctx.currency, `${where}.add`);
        delta.set(month, (delta.get(month) ?? 0) + after - before);
        preview.push(`${month} "${name}": assigned ${money(before)} → ${money(after)}`);
        return {
          month,
          categoryId: row.categoryId,
          categoryRef: row.categoryRef,
          assigned: after,
          before,
          version: current?.version ?? null,
        };
      });

      const parsed = assistantProposalSchema.safeParse({
        kind: "budget",
        summary: input.summary,
        newGroups,
        newCategories: categories,
        categoryChanges,
        groupChanges: input.groupChanges ?? [],
        assignments,
      });
      if (!parsed.success)
        throw new ToolError(parsed.error.issues.map((i) => i.message).join("; "));
      // Money assigned in a month is gone for later months, and later months that assign more
      // than their own income take it from earlier ones (see budget-engine.ts). Estimated
      // without future income, so the warning errs on the safe side.
      const sorted = months.sort();
      const readyToAssignAfter = sorted.map((m) => {
        const earlier = sorted
          .filter((x) => x <= m)
          .reduce((sum, x) => sum + (delta.get(x) ?? 0), 0);
        const later = sorted.filter((x) => x > m).reduce((sum, x) => sum + (delta.get(x) ?? 0), 0);
        const before = monthData.get(m)?.readyToAssign ?? 0;
        return { month: m, readyToAssign: money(before - earlier - Math.max(0, later)) };
      });
      return {
        proposalId: ctx.propose(parsed.data),
        status: "shown to the user, not saved yet",
        changes: preview,
        readyToAssignAfter,
        ...(readyToAssignAfter.some((row) => row.readyToAssign.startsWith("-"))
          ? {
              warning:
                "Ready to Assign would go negative. Take money from categories instead, or tell the user.",
            }
          : {}),
      };
    },
  }),
];

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io: "input" }) as Record<
    string,
    unknown
  >;
  return rest;
}

/** The tools offered in one conversation, and a runner that turns any failure into text. */
export function createToolbox(ctx: ToolContext) {
  const available = tools.filter((t) => ctx.canEdit || !t.write);
  const data = new BudgetData(ctx);
  const specs: ToolSpec[] = available.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: jsonSchema(t.input),
  }));

  async function run(name: string, input: unknown): Promise<{ content: string; isError: boolean }> {
    const definition = available.find((t) => t.name === name);
    if (!definition) return { content: `Unknown tool: ${name}`, isError: true };
    const parsed = definition.input.safeParse(input ?? {});
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`);
      return { content: `Invalid input. ${issues.join("; ")}`, isError: true };
    }
    try {
      const result = await definition.run(parsed.data, ctx, data);
      return { content: JSON.stringify(result), isError: false };
    } catch (error) {
      if (error instanceof ToolError) return { content: error.message, isError: true };
      if (error instanceof z.ZodError) {
        return { content: error.issues[0]?.message ?? "Invalid data", isError: true };
      }
      throw error;
    }
  }

  return { specs, run };
}
