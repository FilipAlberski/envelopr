import {
  bulkClearedSchema,
  createTransactionSchema,
  idSchema,
  type PayeeDto,
  type PayeeSystemKind,
  type TransactionPageDto,
  transactionListQuerySchema,
  updatePayeeSchema,
  updateTransactionSchema,
} from "@envelopr/shared";
import { and, asc, desc, eq, exists, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import { payees, subtransactions, transactions } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";
import {
  createTransaction,
  deleteTransaction,
  getTransactionDto,
  toTransactionDtos,
  updateTransaction,
} from "../services/ledger.ts";

type BudgetParams = { Params: { budgetId: string } };
type TransactionParams = { Params: { budgetId: string; transactionId: string } };
type PayeeParams = { Params: { budgetId: string; payeeId: string } };

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The transaction a client already created with this id, if it belongs to the budget. */
async function existingClientTransaction(db: AppDeps["db"], budgetId: string, id: string) {
  const [row] = await db
    .select({ budgetId: transactions.budgetId })
    .from(transactions)
    .where(eq(transactions.id, id));
  if (!row) return null;
  if (row.budgetId !== budgetId) {
    throw conflict("Transakcja o tym identyfikatorze już istnieje", "transaction_exists");
  }
  return getTransactionDto(db, budgetId, id);
}

function isUniqueViolation(error: unknown): boolean {
  for (let current = error; current instanceof Object; current = (current as Error).cause) {
    if ((current as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

export async function transactionRoutes(app: FastifyInstance, deps: AppDeps & { guards: Guards }) {
  const { db, guards } = deps;
  const viewer = guards.requireBudgetRole("viewer");
  const editor = guards.requireBudgetRole("editor");
  const base = "/api/budgets/:budgetId";

  // --- Payees ---------------------------------------------------------------

  app.get<BudgetParams>(`${base}/payees`, { preHandler: viewer }, async (request) => {
    const rows = await db
      .select({
        id: payees.id,
        name: payees.name,
        systemKind: payees.systemKind,
        lastCategoryId: payees.lastCategoryId,
      })
      .from(payees)
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      .where(eq(payees.budgetId, request.budget!.id))
      .orderBy(asc(sql`lower(${payees.name})`));
    return rows.map(
      (r): PayeeDto => ({ ...r, systemKind: r.systemKind as PayeeSystemKind | null }),
    );
  });

  app.patch<PayeeParams>(`${base}/payees/:payeeId`, { preHandler: editor }, async (request) => {
    const input = updatePayeeSchema.parse(request.body);
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const budgetId = request.budget!.id;
    const payeeId = idSchema.parse(request.params.payeeId);
    const [payee] = await db
      .select()
      .from(payees)
      .where(and(eq(payees.id, payeeId), eq(payees.budgetId, budgetId)));
    if (!payee) throw notFound("Nie znaleziono odbiorcy");
    if (payee.systemKind) throw badRequest("Tego odbiorcy nie można zmieniać");
    const [duplicate] = await db
      .select({ id: payees.id })
      .from(payees)
      .where(
        and(
          eq(payees.budgetId, budgetId),
          isNull(payees.systemKind),
          sql`lower(${payees.name}) = lower(${input.name})`,
          sql`${payees.id} <> ${payeeId}`,
        ),
      );
    if (duplicate) throw conflict("Odbiorca o tej nazwie już istnieje", "payee_exists");
    await db.update(payees).set({ name: input.name }).where(eq(payees.id, payeeId));
    return { ...payee, name: input.name };
  });

  app.delete<PayeeParams>(
    `${base}/payees/:payeeId`,
    { preHandler: editor },
    async (request, reply) => {
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const payeeId = idSchema.parse(request.params.payeeId);
      const deleted = await db
        .delete(payees)
        .where(
          and(eq(payees.id, payeeId), eq(payees.budgetId, budgetId), isNull(payees.systemKind)),
        )
        .returning({ id: payees.id });
      if (deleted.length === 0) throw notFound("Nie znaleziono odbiorcy");
      return reply.status(204).send();
    },
  );

  // --- Transactions ---------------------------------------------------------

  app.get<BudgetParams>(
    `${base}/transactions`,
    { preHandler: viewer },
    async (request): Promise<TransactionPageDto> => {
      const query = transactionListQuerySchema.parse(request.query);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;

      const inSplit = (categoryId: string) =>
        exists(
          db
            .select({ one: sql`1` })
            .from(subtransactions)
            .where(
              and(
                eq(subtransactions.transactionId, transactions.id),
                eq(subtransactions.categoryId, categoryId),
              ),
            ),
        );
      const search = query.q ? `%${escapeLike(query.q)}%` : null;

      const rows = await db
        .select({ t: transactions })
        .from(transactions)
        .leftJoin(payees, eq(payees.id, transactions.payeeId))
        .where(
          and(
            eq(transactions.budgetId, budgetId),
            query.accountId ? eq(transactions.accountId, query.accountId) : undefined,
            query.payeeId ? eq(transactions.payeeId, query.payeeId) : undefined,
            query.cleared ? eq(transactions.cleared, query.cleared) : undefined,
            query.categoryId
              ? or(eq(transactions.categoryId, query.categoryId), inSplit(query.categoryId))
              : undefined,
            query.from ? gte(transactions.date, query.from) : undefined,
            query.to ? lte(transactions.date, query.to) : undefined,
            search ? or(ilike(transactions.memo, search), ilike(payees.name, search)) : undefined,
          ),
        )
        .orderBy(desc(transactions.date), desc(transactions.createdAt), desc(transactions.id))
        .limit(query.limit + 1)
        .offset(query.offset);

      const hasMore = rows.length > query.limit;
      const items = await toTransactionDtos(
        db,
        rows.slice(0, query.limit).map((r) => r.t),
      );
      return { items, hasMore };
    },
  );

  app.get<TransactionParams>(
    `${base}/transactions/:transactionId`,
    { preHandler: viewer },
    (request) =>
      getTransactionDto(
        db,
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        request.budget!.id,
        idSchema.parse(request.params.transactionId),
      ),
  );

  app.post<BudgetParams>(`${base}/transactions`, { preHandler: editor }, async (request, reply) => {
    const input = createTransactionSchema.parse(request.body);
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const budgetId = request.budget!.id;
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const userId = request.user!.id;
    if (input.id) {
      // A retried offline submission: answer with the transaction created the first time.
      const replay = await existingClientTransaction(db, budgetId, input.id);
      if (replay) return replay;
    }
    const id = await db
      .transaction(async (tx) => {
        const created = await createTransaction(tx, budgetId, userId, input);
        await audit(tx, {
          budgetId,
          userId,
          action: "transaction.create",
          entityType: "transaction",
          entityId: created,
          data: { amount: input.amount, date: input.date, accountId: input.accountId },
        });
        return created;
      })
      .catch(async (error: unknown) => {
        // Two retries of the same submission raced; the other one created it.
        if (input.id && isUniqueViolation(error)) {
          const replay = await existingClientTransaction(db, budgetId, input.id);
          if (replay) return null;
        }
        throw error;
      });
    if (!id) return existingClientTransaction(db, budgetId, input.id ?? "");
    reply.status(201);
    return getTransactionDto(db, budgetId, id);
  });

  app.post<BudgetParams>(
    `${base}/transactions/bulk-cleared`,
    { preHandler: editor },
    async (request, reply) => {
      const { ids, cleared } = bulkClearedSchema.parse(request.body);
      const uniqueIds = [...new Set(ids)];
      const { budgetId } = request.params;
      const scope = and(eq(transactions.budgetId, budgetId), inArray(transactions.id, uniqueIds));
      await db.transaction(async (tx) => {
        const rows = await tx
          .select({ id: transactions.id, cleared: transactions.cleared })
          .from(transactions)
          .where(scope)
          .orderBy(transactions.id)
          .for("update");
        if (rows.length !== uniqueIds.length) throw notFound("Nie znaleziono transakcji");
        if (rows.some((row) => row.cleared === "reconciled")) {
          throw conflict(
            "Uzgodnione transakcje nie mogą zmienić statusu",
            "reconciled_transactions",
          );
        }
        await tx.update(transactions).set({ cleared }).where(scope);
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "transaction.bulk_cleared",
          entityType: "transaction",
          data: { previous: rows, cleared },
        });
      });
      return reply.code(204).send();
    },
  );

  app.patch<TransactionParams>(
    `${base}/transactions/:transactionId`,
    { preHandler: editor },
    async (request) => {
      const input = updateTransactionSchema.parse(request.body);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const userId = request.user!.id;
      const id = idSchema.parse(request.params.transactionId);
      await db.transaction(async (tx) => {
        const { before } = await updateTransaction(tx, budgetId, userId, id, input);
        await audit(tx, {
          budgetId,
          userId,
          action: "transaction.update",
          entityType: "transaction",
          entityId: id,
          data: {
            from: { amount: before.amount, date: before.date, categoryId: before.categoryId },
            changes: input,
          },
        });
      });
      return getTransactionDto(db, budgetId, id);
    },
  );

  app.delete<TransactionParams>(
    `${base}/transactions/:transactionId`,
    { preHandler: editor },
    async (request, reply) => {
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const userId = request.user!.id;
      const id = idSchema.parse(request.params.transactionId);
      await db.transaction(async (tx) => {
        const row = await deleteTransaction(tx, budgetId, id);
        await audit(tx, {
          budgetId,
          userId,
          action: "transaction.delete",
          entityType: "transaction",
          entityId: id,
          data: { amount: row.amount, date: row.date, accountId: row.accountId, memo: row.memo },
        });
      });
      return reply.status(204).send();
    },
  );
}
