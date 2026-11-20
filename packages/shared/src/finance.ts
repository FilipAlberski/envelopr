export const ACCOUNT_TYPES = [
  "checking",
  "savings",
  "cash",
  "credit_card",
  "loan",
  "investment",
  "other",
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const SELECTABLE_ACCOUNT_TYPES: readonly AccountType[] = ACCOUNT_TYPES;

/** Whether money in a new account of this type is budgeted by default. */
export function defaultOnBudget(type: AccountType): boolean {
  return type !== "loan" && type !== "investment";
}

export const CLEARED_STATUSES = ["uncleared", "cleared", "reconciled"] as const;
export type ClearedStatus = (typeof CLEARED_STATUSES)[number];

/** Built-in category that receives income ("Ready to Assign"). */
export const CATEGORY_SYSTEM_KINDS = ["inflow"] as const;
export type CategorySystemKind = (typeof CATEGORY_SYSTEM_KINDS)[number];

/** Built-in payees created automatically by the app. */
export const PAYEE_SYSTEM_KINDS = ["starting_balance", "reconciliation"] as const;
export type PayeeSystemKind = (typeof PAYEE_SYSTEM_KINDS)[number];

export interface TransactionShape {
  amount: number;
  payeeId?: string | null;
  payeeName?: string | null;
  categoryId?: string | null;
  transferAccountId?: string | null;
  accountId: string;
  subtransactions?: { amount: number; categoryId?: string | null }[];
}

export type TransactionShapeError =
  | "transfer_with_payee"
  | "transfer_with_split"
  | "transfer_to_self"
  | "split_too_few"
  | "split_sum_mismatch"
  | "split_with_category";

/**
 * Cross-field rules shared by the API and the transaction form.
 * Account-dependent rules (on/off budget) are checked by the API.
 */
export function transactionShapeErrors(t: TransactionShape): TransactionShapeError[] {
  const errors: TransactionShapeError[] = [];
  const splits = t.subtransactions ?? [];
  if (t.transferAccountId) {
    if (t.payeeId || t.payeeName) errors.push("transfer_with_payee");
    if (splits.length > 0) errors.push("transfer_with_split");
    if (t.transferAccountId === t.accountId) errors.push("transfer_to_self");
  }
  if (splits.length > 0) {
    if (splits.length < 2) errors.push("split_too_few");
    if (splits.reduce((sum, s) => sum + s.amount, 0) !== t.amount) {
      errors.push("split_sum_mismatch");
    }
    if (t.categoryId) errors.push("split_with_category");
  }
  return errors;
}

export const TRANSACTION_SHAPE_MESSAGES: Record<TransactionShapeError, string> = {
  transfer_with_payee: "Przelew między kontami nie ma odbiorcy",
  transfer_with_split: "Przelewu nie można podzielić",
  transfer_to_self: "Wybierz inne konto docelowe",
  split_too_few: "Podział musi mieć co najmniej dwie pozycje",
  split_sum_mismatch: "Suma pozycji podziału musi być równa kwocie transakcji",
  split_with_category: "Transakcja podzielona nie ma własnej kategorii",
};
