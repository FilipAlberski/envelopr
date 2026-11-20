import {
  type AccountDto,
  type ClearedStatus,
  type CreateTransactionInput,
  type PayeeSystemKind,
  type SubtransactionInput,
  TRANSACTION_SHAPE_MESSAGES,
  type TransactionDto,
  transactionShapeErrors,
  type UpdateTransactionInput,
} from "@envelopr/shared";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/index.ts";
import {
  accounts,
  categories,
  categoryGroups,
  payees,
  subtransactions,
  transactions,
  user,
} from "../db/schema.ts";
import { badRequest, notFound } from "../lib/errors.ts";

// ---------------------------------------------------------------------------
// System rows
// ---------------------------------------------------------------------------

/** Creates the built-in Inflow group + Ready to Assign category for a new budget. */
export async function createSystemCategories(tx: DbOrTx, budgetId: string) {
  const [group] = await tx
    .insert(categoryGroups)
    .values({ budgetId, name: "Inflow", isSystem: true, sortOrder: 0 })
    .returning({ id: categoryGroups.id });
  if (!group) throw new Error("Failed to create system category group");
  await tx
    .insert(categories)
    .values({ budgetId, groupId: group.id, name: "Ready to Assign", systemKind: "inflow" });
}

export async function inflowCategoryId(tx: DbOrTx, budgetId: string): Promise<string> {
  const [row] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.budgetId, budgetId), eq(categories.systemKind, "inflow")));
  if (!row) throw new Error(`Budget ${budgetId} has no inflow category`);
  return row.id;
}

const SYSTEM_PAYEE_NAMES: Record<PayeeSystemKind, string> = {
  starting_balance: "Starting Balance",
  reconciliation: "Reconciliation Balance Adjustment",
};

export async function systemPayeeId(
  tx: DbOrTx,
  budgetId: string,
  kind: PayeeSystemKind,
): Promise<string> {
  await tx
    .insert(payees)
    .values({ budgetId, name: SYSTEM_PAYEE_NAMES[kind], systemKind: kind })
    .onConflictDoNothing();
  const [row] = await tx
    .select({ id: payees.id })
    .from(payees)
    .where(and(eq(payees.budgetId, budgetId), eq(payees.systemKind, kind)));
  if (!row) throw new Error(`Failed to create system payee ${kind}`);
  return row.id;
}

/** Case-insensitive lookup of a user payee; creates it when missing. */
export async function findOrCreatePayee(tx: DbOrTx, budgetId: string, name: string) {
  const where = and(
    eq(payees.budgetId, budgetId),
    isNull(payees.systemKind),
    sql`lower(${payees.name}) = lower(${name})`,
  );
  const [existing] = await tx.select({ id: payees.id }).from(payees).where(where);
  if (existing) return existing.id;
  await tx.insert(payees).values({ budgetId, name }).onConflictDoNothing();
  const [created] = await tx.select({ id: payees.id }).from(payees).where(where);
  if (!created) throw new Error("Failed to create payee");
  return created.id;
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

const sumAll = sql<number>`coalesce(sum(${transactions.amount}), 0)::bigint`.mapWith(Number);
const sumCleared =
  sql<number>`coalesce(sum(${transactions.amount}) filter (where ${transactions.cleared} <> 'uncleared'), 0)::bigint`.mapWith(
    Number,
  );

export async function listAccountDtos(
  tx: DbOrTx,
  budgetId: string,
  accountId?: string,
): Promise<AccountDto[]> {
  const balances = tx
    .select({
      accountId: transactions.accountId,
      balance: sumAll.as("balance"),
      cleared: sumCleared.as("cleared"),
    })
    .from(transactions)
    .where(eq(transactions.budgetId, budgetId))
    .groupBy(transactions.accountId)
    .as("balances");

  const rows = await tx
    .select({
      account: accounts,
      balance: sql<number>`coalesce(${balances.balance}, 0)`.mapWith(Number),
      cleared: sql<number>`coalesce(${balances.cleared}, 0)`.mapWith(Number),
    })
    .from(accounts)
    .leftJoin(balances, eq(balances.accountId, accounts.id))
    .where(and(eq(accounts.budgetId, budgetId), accountId ? eq(accounts.id, accountId) : undefined))
    .orderBy(asc(accounts.closed), asc(accounts.sortOrder), asc(accounts.name));

  return rows.map(({ account: a, balance, cleared }) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    onBudget: a.onBudget,
    closed: a.closed,
    note: a.note,
    sortOrder: a.sortOrder,
    balance,
    clearedBalance: cleared,
    unclearedBalance: balance - cleared,
    lastReconciledAt: a.lastReconciledAt?.toISOString() ?? null,
    createdAt: a.createdAt.toISOString(),
  }));
}

export async function getAccountDto(tx: DbOrTx, budgetId: string, accountId: string) {
  const [dto] = await listAccountDtos(tx, budgetId, accountId);
  if (!dto) throw notFound("Nie znaleziono konta");
  return dto;
}

async function loadAccount(tx: DbOrTx, budgetId: string, accountId: string) {
  const [row] = await tx
    .select({ id: accounts.id, onBudget: accounts.onBudget, closed: accounts.closed })
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.budgetId, budgetId)));
  if (!row) throw notFound("Nie znaleziono konta");
  return row;
}

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

interface ResolvedInput {
  accountId: string;
  date: string;
  amount: number;
  payeeId: string | null;
  payeeName: string | null;
  categoryId: string | null;
  memo: string | null;
  cleared: ClearedStatus;
  transferAccountId: string | null;
  subtransactions: SubtransactionInput[];
}

type TransactionRow = typeof transactions.$inferSelect;

async function assertCategories(tx: DbOrTx, budgetId: string, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return;
  const found = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.budgetId, budgetId),
        inArray(categories.id, unique),
        isNull(categories.paymentAccountId),
      ),
    );
  if (found.length !== unique.length) throw notFound("Nie znaleziono kategorii");
}

async function assertPayee(tx: DbOrTx, budgetId: string, payeeId: string) {
  const [row] = await tx
    .select({ id: payees.id })
    .from(payees)
    .where(and(eq(payees.id, payeeId), eq(payees.budgetId, budgetId)));
  if (!row) throw notFound("Nie znaleziono odbiorcy");
}

interface Placement {
  /** Category stored on the edited transaction. */
  ownCategoryId: string | null;
  /** Category stored on the mirrored transfer transaction. */
  mirrorCategoryId: string | null;
}

/**
 * Validates the input against the budget's data and decides where the category lives.
 * A transfer only carries a category when money leaves or enters the budget,
 * i.e. exactly one side is an on-budget account; it is stored on that side.
 */
async function validate(tx: DbOrTx, budgetId: string, input: ResolvedInput): Promise<Placement> {
  const shapeErrors = transactionShapeErrors(input);
  if (shapeErrors[0]) throw badRequest(TRANSACTION_SHAPE_MESSAGES[shapeErrors[0]], shapeErrors[0]);

  const account = await loadAccount(tx, budgetId, input.accountId);
  if (input.payeeId) await assertPayee(tx, budgetId, input.payeeId);
  await assertCategories(tx, budgetId, [
    input.categoryId,
    ...input.subtransactions.map((s) => s.categoryId),
  ]);

  if (input.transferAccountId) {
    const target = await loadAccount(tx, budgetId, input.transferAccountId);
    const crossesBudget = account.onBudget !== target.onBudget;
    if (input.categoryId && !crossesBudget) {
      throw badRequest(
        account.onBudget
          ? "Przelew między kontami budżetowymi nie ma kategorii"
          : "Konta śledzone nie mają kategorii",
        "transfer_category",
      );
    }
    return {
      ownCategoryId: account.onBudget ? input.categoryId : null,
      mirrorCategoryId: target.onBudget ? input.categoryId : null,
    };
  }

  const categorised = input.categoryId || input.subtransactions.some((s) => s.categoryId);
  if (!account.onBudget && categorised) {
    throw badRequest("Konta śledzone nie mają kategorii", "tracking_category");
  }
  return { ownCategoryId: input.categoryId, mirrorCategoryId: null };
}

async function ensureAccountsOpen(tx: DbOrTx, budgetId: string, ids: (string | null)[]) {
  for (const id of new Set(ids)) {
    if (!id) continue;
    const account = await loadAccount(tx, budgetId, id);
    if (account.closed) throw badRequest("To konto jest zamknięte", "account_closed");
  }
}

async function resolvePayee(tx: DbOrTx, budgetId: string, input: ResolvedInput) {
  if (!input.payeeId && input.payeeName) {
    input.payeeId = await findOrCreatePayee(tx, budgetId, input.payeeName);
  }
  input.payeeName = null;
}

async function replaceSubtransactions(
  tx: DbOrTx,
  transactionId: string,
  subs: SubtransactionInput[],
) {
  await tx.delete(subtransactions).where(eq(subtransactions.transactionId, transactionId));
  if (subs.length === 0) return;
  await tx.insert(subtransactions).values(
    subs.map((s, i) => ({
      transactionId,
      categoryId: s.categoryId,
      amount: s.amount,
      memo: s.memo || null,
      sortOrder: i,
    })),
  );
}

/** Remembers the category so the form can suggest it next time. */
async function rememberPayeeCategory(tx: DbOrTx, input: ResolvedInput) {
  if (input.payeeId && input.categoryId && !input.transferAccountId) {
    await tx
      .update(payees)
      .set({ lastCategoryId: input.categoryId })
      .where(eq(payees.id, input.payeeId));
  }
}

async function syncMirror(
  tx: DbOrTx,
  budgetId: string,
  row: TransactionRow,
  input: ResolvedInput,
  placement: Placement,
  userId: string | null,
) {
  const existingMirrorId = row.transferTransactionId;
  if (!input.transferAccountId) {
    if (existingMirrorId) {
      await tx
        .update(transactions)
        .set({ transferTransactionId: null })
        .where(eq(transactions.id, row.id));
      await tx.delete(transactions).where(eq(transactions.id, existingMirrorId));
    }
    return;
  }

  const mirrorValues = {
    accountId: input.transferAccountId,
    date: input.date,
    amount: -input.amount,
    memo: input.memo,
    categoryId: placement.mirrorCategoryId,
    transferAccountId: input.accountId,
    transferTransactionId: row.id,
    payeeId: null,
  };

  if (existingMirrorId) {
    const updated = await tx
      .update(transactions)
      .set(mirrorValues)
      .where(eq(transactions.id, existingMirrorId))
      .returning({ id: transactions.id });
    if (updated.length > 0) return;
  }

  const [mirror] = await tx
    .insert(transactions)
    .values({ ...mirrorValues, budgetId, createdBy: userId, cleared: "uncleared" })
    .returning({ id: transactions.id });
  if (!mirror) throw new Error("Failed to create transfer counterpart");
  await tx
    .update(transactions)
    .set({ transferTransactionId: mirror.id })
    .where(eq(transactions.id, row.id));
}

export async function createTransaction(
  tx: DbOrTx,
  budgetId: string,
  userId: string | null,
  raw: CreateTransactionInput,
  origin?: { source: "csv" | "scheduled"; importId: string },
): Promise<string> {
  const input: ResolvedInput = {
    accountId: raw.accountId,
    date: raw.date,
    amount: raw.amount,
    payeeId: raw.payeeId ?? null,
    payeeName: raw.payeeName ?? null,
    categoryId: raw.categoryId ?? null,
    memo: raw.memo || null,
    cleared: raw.cleared ?? "uncleared",
    transferAccountId: raw.transferAccountId ?? null,
    subtransactions: raw.subtransactions ?? [],
  };
  const placement = await validate(tx, budgetId, input);
  await ensureAccountsOpen(tx, budgetId, [input.accountId, input.transferAccountId]);
  await resolvePayee(tx, budgetId, input);

  const [row] = await tx
    .insert(transactions)
    .values({
      ...(raw.id ? { id: raw.id } : {}),
      budgetId,
      accountId: input.accountId,
      date: input.date,
      amount: input.amount,
      payeeId: input.payeeId,
      categoryId: placement.ownCategoryId,
      memo: input.memo,
      cleared: input.cleared,
      transferAccountId: input.transferAccountId,
      ...origin,
      createdBy: userId,
    })
    .returning();
  if (!row) throw new Error("Transaction insert returned no row");
  await replaceSubtransactions(tx, row.id, input.subtransactions);
  await syncMirror(tx, budgetId, row, input, placement, userId);
  await rememberPayeeCategory(tx, input);
  return row.id;
}

async function loadTransaction(tx: DbOrTx, budgetId: string, id: string) {
  const [row] = await tx
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.budgetId, budgetId)))
    .for("update");
  if (!row) throw notFound("Nie znaleziono transakcji");
  return row;
}

export async function updateTransaction(
  tx: DbOrTx,
  budgetId: string,
  userId: string,
  id: string,
  patch: UpdateTransactionInput,
): Promise<{ before: TransactionRow }> {
  const row = await loadTransaction(tx, budgetId, id);

  // For a transfer whose category lives on the other side, present it as the transaction's own.
  let currentCategoryId = row.categoryId;
  if (!currentCategoryId && row.transferTransactionId) {
    const [mirror] = await tx
      .select({ categoryId: transactions.categoryId })
      .from(transactions)
      .where(eq(transactions.id, row.transferTransactionId));
    currentCategoryId = mirror?.categoryId ?? null;
  }
  const currentSubs = await tx
    .select({
      categoryId: subtransactions.categoryId,
      amount: subtransactions.amount,
      memo: subtransactions.memo,
    })
    .from(subtransactions)
    .where(eq(subtransactions.transactionId, row.id))
    .orderBy(asc(subtransactions.sortOrder));

  const has = (key: keyof UpdateTransactionInput) => patch[key] !== undefined;
  const input: ResolvedInput = {
    accountId: patch.accountId ?? row.accountId,
    date: patch.date ?? row.date,
    amount: patch.amount ?? row.amount,
    payeeId: has("payeeId") || has("payeeName") ? (patch.payeeId ?? null) : row.payeeId,
    payeeName: patch.payeeName ?? null,
    categoryId: has("categoryId") ? (patch.categoryId ?? null) : currentCategoryId,
    memo: has("memo") ? patch.memo || null : row.memo,
    cleared: patch.cleared ?? row.cleared,
    transferAccountId: has("transferAccountId")
      ? (patch.transferAccountId ?? null)
      : row.transferAccountId,
    subtransactions: patch.subtransactions ?? currentSubs,
  };
  // Switching to a transfer clears the payee; a split clears the parent category.
  if (input.transferAccountId && !has("payeeId") && !has("payeeName")) input.payeeId = null;
  if (has("subtransactions") && input.subtransactions.length > 0 && !has("categoryId")) {
    input.categoryId = null;
  }

  const placement = await validate(tx, budgetId, input);
  const touchedAccounts = [
    input.accountId !== row.accountId ? input.accountId : null,
    input.transferAccountId !== row.transferAccountId ? input.transferAccountId : null,
  ];
  await ensureAccountsOpen(tx, budgetId, touchedAccounts);
  await resolvePayee(tx, budgetId, input);

  const [updated] = await tx
    .update(transactions)
    .set({
      accountId: input.accountId,
      date: input.date,
      amount: input.amount,
      payeeId: input.payeeId,
      categoryId: placement.ownCategoryId,
      memo: input.memo,
      cleared: input.cleared,
      transferAccountId: input.transferAccountId,
    })
    .where(eq(transactions.id, row.id))
    .returning();
  if (!updated) throw notFound("Nie znaleziono transakcji");
  if (has("subtransactions") || has("amount")) {
    await replaceSubtransactions(tx, row.id, input.subtransactions);
  }
  await syncMirror(tx, budgetId, updated, input, placement, userId);
  await rememberPayeeCategory(tx, input);
  return { before: row };
}

export async function deleteTransaction(tx: DbOrTx, budgetId: string, id: string) {
  const row = await loadTransaction(tx, budgetId, id);
  const ids = row.transferTransactionId ? [row.id, row.transferTransactionId] : [row.id];
  await tx.delete(transactions).where(inArray(transactions.id, ids));
  return row;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function toTransactionDtos(
  tx: DbOrTx,
  rows: TransactionRow[],
): Promise<TransactionDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const creatorIds = [...new Set(rows.map((r) => r.createdBy).filter((v): v is string => !!v))];

  const [subs, creators] = await Promise.all([
    tx
      .select()
      .from(subtransactions)
      .where(inArray(subtransactions.transactionId, ids))
      .orderBy(asc(subtransactions.sortOrder)),
    creatorIds.length > 0
      ? tx.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, creatorIds))
      : Promise.resolve([]),
  ]);
  const creatorById = new Map(creators.map((c) => [c.id, c]));
  const subsById = Map.groupBy(subs, (s) => s.transactionId);

  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    date: r.date,
    amount: r.amount,
    payeeId: r.payeeId,
    categoryId: r.categoryId,
    memo: r.memo,
    cleared: r.cleared,
    transferAccountId: r.transferAccountId,
    transferTransactionId: r.transferTransactionId,
    subtransactions: (subsById.get(r.id) ?? []).map((s) => ({
      id: s.id,
      categoryId: s.categoryId,
      amount: s.amount,
      memo: s.memo,
    })),
    createdBy: r.createdBy ? (creatorById.get(r.createdBy) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function getTransactionDto(tx: DbOrTx, budgetId: string, id: string) {
  const rows = await tx
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.budgetId, budgetId)));
  const [dto] = await toTransactionDtos(tx, rows);
  if (!dto) throw notFound("Nie znaleziono transakcji");
  return dto;
}

/** Whether the account has transfers to/from other accounts (blocks deletion). */
export async function accountHasTransfers(tx: DbOrTx, accountId: string) {
  const [row] = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        sql`${transactions.transferAccountId} is not null`,
        ne(transactions.transferAccountId, accountId),
      ),
    )
    .limit(1);
  return Boolean(row);
}
