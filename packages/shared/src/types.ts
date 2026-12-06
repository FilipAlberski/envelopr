import type { AccountType, CategorySystemKind, ClearedStatus, PayeeSystemKind } from "./finance.ts";
import type { RecurrenceInterval } from "./recurrence.ts";
import type { BudgetRole } from "./roles.ts";

export interface UserDto {
  id: string;
  name: string;
  email: string;
  isInstanceAdmin: boolean;
  twoFactorEnabled?: boolean;
}

export interface BudgetDto {
  id: string;
  name: string;
  currency: string;
  role: BudgetRole;
  memberCount: number;
  /** The owner allowed the AI assistant to read this budget. */
  assistantEnabled: boolean;
  createdAt: string;
}

export interface BudgetMemberDto {
  userId: string;
  name: string;
  email: string;
  role: BudgetRole;
  joinedAt: string;
}

export interface InviteDto {
  id: string;
  token: string;
  email: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface InstanceStatusDto {
  /** True when no user exists yet — the UI shows the first-run setup screen. */
  needsSetup: boolean;
  allowRegistration: boolean;
  version: string;
}

export interface ApiErrorDto {
  error: string;
  message: string;
  issues?: { path: string; message: string }[];
}

export interface AccountDto {
  id: string;
  name: string;
  type: AccountType;
  onBudget: boolean;
  closed: boolean;
  note: string | null;
  sortOrder: number;
  /** All transactions. */
  balance: number;
  /** Cleared + reconciled transactions. */
  clearedBalance: number;
  unclearedBalance: number;
  lastReconciledAt: string | null;
  createdAt: string;
}

export interface CategoryDto {
  id: string;
  groupId: string;
  name: string;
  hidden: boolean;
  sortOrder: number;
  note: string | null;
  systemKind: CategorySystemKind | null;
  paymentAccountId: string | null;
  monthlyGoal: number | null;
  /** A total to reach by goalMonth ("YYYY-MM"); set instead of monthlyGoal. */
  goalTarget: number | null;
  goalMonth: string | null;
  /** Set for finished events: hidden everywhere except reports and the archive. */
  archivedAt: string | null;
}

export interface ArchivedCategoryDto {
  id: string;
  name: string;
  groupName: string;
  archivedAt: string;
  /** Everything ever assigned to the category. */
  assigned: number;
  /** Money spent (positive), over all transactions in the category. */
  spent: number;
  transactionCount: number;
  firstDate: string | null;
  lastDate: string | null;
}

export interface CategoryGroupDto {
  id: string;
  name: string;
  hidden: boolean;
  sortOrder: number;
  isSystem: boolean;
  categories: CategoryDto[];
}

export interface PayeeDto {
  id: string;
  name: string;
  systemKind: PayeeSystemKind | null;
  /** Category of the most recent categorised transaction — used for suggestions. */
  lastCategoryId: string | null;
}

export interface SubtransactionDto {
  id: string;
  categoryId: string | null;
  amount: number;
  memo: string | null;
}

export interface TransactionDto {
  id: string;
  accountId: string;
  date: string;
  amount: number;
  payeeId: string | null;
  categoryId: string | null;
  memo: string | null;
  cleared: ClearedStatus;
  transferAccountId: string | null;
  transferTransactionId: string | null;
  subtransactions: SubtransactionDto[];
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionPageDto {
  items: TransactionDto[];
  hasMore: boolean;
}

export interface ReconcileResultDto {
  account: AccountDto;
  /** Amount of the adjustment transaction (0 when balances matched). */
  adjustment: number;
}

export interface MonthActivityDto {
  month: string;
  /** Sum of categorised transactions per category (negative = spending). */
  activity: Record<string, number>;
  /** Number of transactions on budget accounts without a category in this month. */
  uncategorizedCount: number;
}

export interface BudgetMonthDto {
  readyToAssign: number;
  assignedInFuture: number;
  categories: Record<
    string,
    {
      assigned: number;
      activity: number;
      available: number;
      version: string | null;
      /** What the goal asks to assign this month (monthly or "target by month"), or null. */
      goal: number | null;
    }
  >;
}

export interface BudgetReportsDto {
  spending: { categoryId: string; name: string; amount: number }[];
  months: { month: string; income: number; expense: number; netWorth: number }[];
}

export interface BudgetAuditEntryDto {
  id: string;
  action: string;
  author: string | null;
  createdAt: string;
}

export interface ScheduleDto {
  id: string;
  accountId: string;
  amount: number;
  payeeName: string | null;
  categoryId: string | null;
  memo: string | null;
  startDate: string;
  nextDate: string;
  interval: RecurrenceInterval;
  enabled: boolean;
}

export interface StatementImportResultDto {
  /** New transactions created from statement rows. */
  imported: number;
  /** Rows that confirmed a transaction entered by hand or by a schedule. */
  matched: number;
  /** Rows already imported earlier. */
  skipped: number;
}
