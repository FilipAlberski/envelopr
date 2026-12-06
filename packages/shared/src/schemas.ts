import { z } from "zod";
import { isIsoDate } from "./date.ts";
import { ACCOUNT_TYPES, CLEARED_STATUSES } from "./finance.ts";
import { isValidCurrency } from "./money.ts";
import { isMonth } from "./month.ts";
import { recurrenceIntervals } from "./recurrence.ts";
import { BUDGET_ROLES } from "./roles.ts";

export const passwordSchema = z
  .string()
  .min(10, "Hasło musi mieć co najmniej 10 znaków")
  .max(256, "Hasło jest za długie");

export const emailSchema = z.email("Nieprawidłowy adres email").max(254).toLowerCase();

export const nameSchema = z.string().trim().min(1, "Podaj imię").max(80);

export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  /** Required unless this is the very first user of the instance or open registration is on. */
  inviteToken: z.string().min(1).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Podaj hasło"),
  rememberMe: z.boolean().optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isValidCurrency, "Nieznana waluta (użyj kodu ISO 4217, np. PLN)");

export const budgetRoleSchema = z.enum(BUDGET_ROLES);

export const createBudgetSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę budżetu").max(100),
  currency: currencySchema.default("PLN"),
});
export type CreateBudgetInput = z.infer<typeof createBudgetSchema>;

export const updateBudgetSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  /** Allow sending this budget's data to the instance's AI assistant. */
  assistantEnabled: z.boolean().optional(),
});
export type UpdateBudgetInput = z.infer<typeof updateBudgetSchema>;

export const addMemberSchema = z.object({
  email: emailSchema,
  role: budgetRoleSchema,
});
export type AddMemberInput = z.infer<typeof addMemberSchema>;

export const updateMemberSchema = z.object({
  role: budgetRoleSchema,
});
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const createInviteSchema = z.object({
  /** Optional: lock the invite to a specific email address. */
  email: emailSchema.optional(),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const adminResetPasswordSchema = z.object({
  newPassword: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});

// ---------------------------------------------------------------------------
// Accounts, categories, payees, transactions
// ---------------------------------------------------------------------------

/** Integer amount in minor units (e.g. grosze). */
export const moneySchema = z
  .number("Podaj kwotę")
  .int("Kwota musi być liczbą całkowitą w groszach")
  .refine(Number.isSafeInteger, "Kwota jest za duża");

export const isoDateSchema = z.string().refine(isIsoDate, "Nieprawidłowa data (RRRR-MM-DD)");
export const monthSchema = z.string().refine(isMonth, "Nieprawidłowy miesiąc (RRRR-MM)");
export const idSchema = z.uuid("Nieprawidłowy identyfikator");

const memoSchema = z.string().trim().max(500, "Notatka jest za długa").nullable();
const noteSchema = z.string().trim().max(2000).nullable();
const sortOrderSchema = z.number().int().min(0).max(1_000_000);

export const accountTypeSchema = z.enum(ACCOUNT_TYPES);
export const clearedStatusSchema = z.enum(CLEARED_STATUSES);

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę konta").max(100),
  type: accountTypeSchema,
  /** Defaults to defaultOnBudget(type). Cannot be changed later. */
  onBudget: z.boolean().optional(),
  startingBalance: moneySchema.default(0),
  /** Date of the starting balance transaction; defaults to today on the server. */
  startingDate: isoDateSchema.optional(),
  note: noteSchema.optional(),
});
export type CreateAccountInput = z.input<typeof createAccountSchema>;

export const updateAccountSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę konta").max(100).optional(),
  note: noteSchema.optional(),
  closed: z.boolean().optional(),
  sortOrder: sortOrderSchema.optional(),
});
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

export const reconcileAccountSchema = z.object({
  /** The cleared balance shown by the bank, in minor units. */
  balance: moneySchema,
  /** Date of the adjustment transaction, if one is needed. */
  date: isoDateSchema.optional(),
  /**
   * Uncleared transactions of this account that already show at the bank. They are marked
   * cleared before the balances are compared, so they are not booked twice as an adjustment.
   */
  clearTransactionIds: z.array(idSchema).max(1000).optional(),
});
export type ReconcileAccountInput = z.infer<typeof reconcileAccountSchema>;

const categoryNameSchema = z.string().trim().min(1, "Podaj nazwę").max(100);

export const createCategoryGroupSchema = z.object({ name: categoryNameSchema });
export const updateCategoryGroupSchema = z.object({
  name: categoryNameSchema.optional(),
  hidden: z.boolean().optional(),
  sortOrder: sortOrderSchema.optional(),
});
export const createCategorySchema = z.object({ groupId: idSchema, name: categoryNameSchema });
export const updateCategorySchema = z
  .object({
    name: categoryNameSchema.optional(),
    groupId: idSchema.optional(),
    hidden: z.boolean().optional(),
    sortOrder: sortOrderSchema.optional(),
    note: noteSchema.optional(),
    monthlyGoal: moneySchema
      .refine((amount) => amount > 0, "Cel musi być większy od zera")
      .nullable()
      .optional(),
    goalTarget: moneySchema
      .refine((amount) => amount > 0, "Cel musi być większy od zera")
      .nullable()
      .optional(),
    goalMonth: monthSchema.nullable().optional(),
  })
  .refine(
    // Amount and month always come together: both set, or both null to remove the goal.
    (input) =>
      (input.goalTarget === undefined && input.goalMonth === undefined) ||
      (input.goalTarget !== undefined &&
        input.goalMonth !== undefined &&
        (input.goalTarget === null) === (input.goalMonth === null)),
    { path: ["goalMonth"], message: "Podaj kwotę i termin celu" },
  );
export const archiveCategorySchema = z.object({
  /** The month whose leftover is released (the one the person is looking at). */
  month: monthSchema,
  /** Where the leftover goes; null returns it to Ready to Assign. */
  moveTo: idSchema.nullable().optional(),
});
export const deleteCategorySchema = z.object({
  /** Move existing transactions to this category; when absent they become uncategorised. */
  reassignTo: idSchema.nullable().optional(),
});

export const updatePayeeSchema = z.object({ name: z.string().trim().min(1).max(100) });

export const subtransactionInputSchema = z.object({
  categoryId: idSchema.nullable(),
  amount: moneySchema,
  memo: memoSchema.optional(),
});
export type SubtransactionInput = z.infer<typeof subtransactionInputSchema>;

const transactionFields = {
  accountId: idSchema,
  date: isoDateSchema,
  amount: moneySchema,
  payeeId: idSchema.nullable().optional(),
  /** Free-text payee: reuses an existing payee with this name or creates one. */
  payeeName: z.string().trim().min(1).max(100).nullable().optional(),
  categoryId: idSchema.nullable().optional(),
  memo: memoSchema.optional(),
  cleared: clearedStatusSchema.optional(),
  /** Set for transfers: the other account. The API creates the mirrored transaction. */
  transferAccountId: idSchema.nullable().optional(),
  subtransactions: z.array(subtransactionInputSchema).max(50).optional(),
};

export const createTransactionSchema = z.object({
  ...transactionFields,
  /**
   * Optional id chosen by the client, so a transaction queued offline can be retried
   * without creating duplicates.
   */
  id: idSchema.optional(),
});
export type CreateTransactionInput = z.input<typeof createTransactionSchema>;

export const updateTransactionSchema = z.object(transactionFields).partial();
export type UpdateTransactionInput = z.input<typeof updateTransactionSchema>;

export const transactionListQuerySchema = z.object({
  accountId: idSchema.optional(),
  categoryId: idSchema.optional(),
  payeeId: idSchema.optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  q: z.string().trim().max(100).optional(),
  cleared: clearedStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
export type TransactionListQuery = z.input<typeof transactionListQuerySchema>;

export const updateAssignmentsSchema = z
  .array(z.object({ categoryId: idSchema, assigned: moneySchema, version: idSchema.nullable() }))
  .min(1)
  .max(2)
  .refine(
    (rows) => rows.length === 1 || rows[0]?.categoryId !== rows[1]?.categoryId,
    "Wybierz różne kategorie",
  );

export type UpdateAssignmentsInput = z.infer<typeof updateAssignmentsSchema>;

/** Sets assigned amounts of many categories at once (quick budgeting). */
export const bulkAssignmentsSchema = z.object({
  changes: z
    .array(z.object({ categoryId: idSchema, assigned: moneySchema, version: idSchema.nullable() }))
    .min(1)
    .max(500)
    .refine(
      (rows) => new Set(rows.map((row) => row.categoryId)).size === rows.length,
      "Każda kategoria może wystąpić raz",
    ),
});
export type BulkAssignmentsInput = z.infer<typeof bulkAssignmentsSchema>;

export const reorderCategorySchema = z.object({
  categoryId: idSchema,
  groupId: idSchema,
  beforeId: idSchema.nullable(),
});
export type ReorderCategoryInput = z.infer<typeof reorderCategorySchema>;

export const bulkClearedSchema = z.object({
  ids: z.array(idSchema).min(1).max(100),
  cleared: z.enum(["cleared", "uncleared"]),
});
export type BulkClearedInput = z.infer<typeof bulkClearedSchema>;

export const statementImportSchema = z.object({
  accountId: idSchema,
  rows: z
    .array(
      createTransactionSchema
        .pick({ date: true, amount: true, payeeName: true, memo: true })
        .extend({ externalId: z.string().trim().min(1).max(256).optional() }),
    )
    .min(1)
    .max(2000),
});
export type StatementImportInput = z.infer<typeof statementImportSchema>;

export const scheduleSchema = createTransactionSchema
  .pick({ accountId: true, amount: true, payeeName: true, categoryId: true, memo: true })
  .extend({
    startDate: isoDateSchema,
    interval: z.enum(recurrenceIntervals),
    enabled: z.boolean().default(true),
  })
  .refine(({ amount }) => amount !== 0, {
    path: ["amount"],
    message: "Kwota musi być różna od zera",
  });

export type ScheduleInput = z.output<typeof scheduleSchema>;
