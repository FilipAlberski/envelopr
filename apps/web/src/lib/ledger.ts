import {
  type AccountDto,
  type CategoryDto,
  type CategoryGroupDto,
  formatMoney,
  type PayeeDto,
  type TransactionDto,
} from "@envelopr/shared";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { currentLocale } from "@/i18n";
import { accountsQuery, budgetQuery, categoriesQuery, payeesQuery } from "./queries";

/** Formats minor units in the budget's currency and the UI language. */
export function useMoney(budgetId: string) {
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { i18n } = useTranslation();
  const locale = currentLocale();
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-create when the language changes
  return useCallback(
    (minor: number, signDisplay: "auto" | "exceptZero" = "auto") =>
      formatMoney(minor, budget.currency, { locale, signDisplay }),
    [budget.currency, locale, i18n.language],
  );
}

export interface CategoryOption extends CategoryDto {
  groupName: string;
  isSystemGroup: boolean;
}

/** Lookup maps and display names for ids that appear in transactions. */
export function useLedgerLookups(budgetId: string) {
  const { t } = useTranslation();
  const accounts = useQuery(accountsQuery(budgetId)).data ?? EMPTY_ACCOUNTS;
  const groups = useQuery(categoriesQuery(budgetId)).data ?? EMPTY_GROUPS;
  const payees = useQuery(payeesQuery(budgetId)).data ?? EMPTY_PAYEES;

  return useMemo(() => {
    const accountById = new Map(accounts.map((a) => [a.id, a]));
    const payeeById = new Map(payees.map((p) => [p.id, p]));
    const categoryOptions: CategoryOption[] = groups.flatMap((g) =>
      g.categories.map((c) => ({ ...c, groupName: g.name, isSystemGroup: g.isSystem })),
    );
    const categoryById = new Map(categoryOptions.map((c) => [c.id, c]));

    const categoryName = (c: CategoryDto | undefined) =>
      !c ? "" : c.systemKind === "inflow" ? t("ledger.readyToAssign") : c.name;
    const payeeName = (p: PayeeDto | undefined) =>
      !p ? "" : p.systemKind ? t(`ledger.systemPayee.${p.systemKind}`) : p.name;

    return {
      accounts,
      groups,
      payees,
      accountById,
      payeeById,
      categoryById,
      categoryOptions,
      categoryName,
      categoryLabel: (id: string | null) => categoryName(id ? categoryById.get(id) : undefined),
      payeeLabel: (tx: TransactionDto) => {
        if (tx.transferAccountId) {
          const other = accountById.get(tx.transferAccountId);
          return t("ledger.transferLabel", { account: other?.name ?? "?" });
        }
        return payeeName(tx.payeeId ? payeeById.get(tx.payeeId) : undefined);
      },
      /** What to show in the category column of the register. */
      transactionCategory: (tx: TransactionDto) => {
        if (tx.subtransactions.length > 0) return t("ledger.split");
        if (tx.categoryId) return categoryName(categoryById.get(tx.categoryId));
        if (tx.transferAccountId) {
          const own = accountById.get(tx.accountId);
          const other = accountById.get(tx.transferAccountId);
          // Budget-to-budget transfers never need a category.
          if (own?.onBudget && other?.onBudget) return "";
        }
        const own = accountById.get(tx.accountId);
        return own?.onBudget ? t("ledger.uncategorized") : "";
      },
    };
  }, [accounts, groups, payees, t]);
}

export type LedgerLookups = ReturnType<typeof useLedgerLookups>;

const EMPTY_ACCOUNTS: AccountDto[] = [];
const EMPTY_GROUPS: CategoryGroupDto[] = [];
const EMPTY_PAYEES: PayeeDto[] = [];

const lastAccountKey = (budgetId: string) => `envelopr.lastAccount.${budgetId}`;

export const lastUsedAccount = (budgetId: string) => localStorage.getItem(lastAccountKey(budgetId));
export const rememberAccount = (budgetId: string, accountId: string) =>
  localStorage.setItem(lastAccountKey(budgetId), accountId);

export function amountClass(minor: number) {
  return minor > 0
    ? "text-emerald-600 dark:text-emerald-400"
    : minor < 0
      ? ""
      : "text-muted-foreground";
}

/** "listopad 2026" in the UI language. */
/** "listopad 2026", or "lis 2026" with the short style (phone top bar). */
export function formatMonthLabel(month: string, style: "long" | "short" = "long") {
  return new Intl.DateTimeFormat(currentLocale(), { month: style, year: "numeric" })
    .format(new Date(`${month}-01T12:00:00`))
    .replace(".", "");
}

export function formatDate(date: string, style: "short" | "long" = "short") {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(
    currentLocale(),
    style === "short"
      ? { day: "numeric", month: "short" }
      : { weekday: "long", day: "numeric", month: "long", year: "numeric" },
  ).format(new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}
