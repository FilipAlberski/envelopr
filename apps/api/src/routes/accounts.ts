import {
  createAccountSchema,
  defaultOnBudget,
  type ReconcileResultDto,
  reconcileAccountSchema,
  todayIso,
  updateAccountSchema,
} from "@envelopr/shared";
import { and, eq, inArray, max } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import { accounts, categories, categoryGroups, transactions } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, conflict } from "../lib/errors.ts";
import {
  accountHasTransfers,
  getAccountDto,
  inflowCategoryId,
  listAccountDtos,
  systemPayeeId,
} from "../services/ledger.ts";

type BudgetParams = { Params: { budgetId: string } };
type AccountParams = { Params: { budgetId: string; accountId: string } };

export async function accountRoutes(app: FastifyInstance, deps: AppDeps & { guards: Guards }) {
  const { db, guards } = deps;
  const viewer = guards.requireBudgetRole("viewer");
  const editor = guards.requireBudgetRole("editor");
  const base = "/api/budgets/:budgetId/accounts";

  app.get<BudgetParams>(base, { preHandler: viewer }, (request) =>
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    listAccountDtos(db, request.budget!.id),
  );

  app.get<AccountParams>(`${base}/:accountId`, { preHandler: viewer }, (request) =>
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    getAccountDto(db, request.budget!.id, request.params.accountId),
  );

  app.post<BudgetParams>(base, { preHandler: editor }, async (request, reply) => {
    const input = createAccountSchema.parse(request.body);
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const budgetId = request.budget!.id;
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const userId = request.user!.id;
    const onBudget = input.onBudget ?? defaultOnBudget(input.type);

    const accountId = await db.transaction(async (tx) => {
      const [last] = await tx
        .select({ value: max(accounts.sortOrder) })
        .from(accounts)
        .where(eq(accounts.budgetId, budgetId));
      const [account] = await tx
        .insert(accounts)
        .values({
          budgetId,
          name: input.name,
          type: input.type,
          onBudget,
          note: input.note ?? null,
          sortOrder: (last?.value ?? -1) + 1,
        })
        .returning({ id: accounts.id });
      if (!account) throw new Error("Account insert returned no row");

      if (input.type === "credit_card" && onBudget) {
        const [group] = await tx
          .insert(categoryGroups)
          .values({ budgetId, name: input.name, isSystem: true })
          .returning({ id: categoryGroups.id });
        if (!group) throw new Error("Payment group insert returned no row");
        await tx.insert(categories).values({
          budgetId,
          groupId: group.id,
          name: input.name,
          paymentAccountId: account.id,
        });
      }

      // An opening card debt is excluded from Ready to Assign by the budget engine.
      if (input.startingBalance !== 0) {
        await tx.insert(transactions).values({
          budgetId,
          accountId: account.id,
          date: input.startingDate ?? todayIso(),
          amount: input.startingBalance,
          payeeId: await systemPayeeId(tx, budgetId, "starting_balance"),
          categoryId: onBudget ? await inflowCategoryId(tx, budgetId) : null,
          cleared: "cleared",
          createdBy: userId,
        });
      }
      await audit(tx, {
        budgetId,
        userId,
        action: "account.create",
        entityType: "account",
        entityId: account.id,
        data: {
          name: input.name,
          type: input.type,
          onBudget,
          startingBalance: input.startingBalance,
        },
      });
      return account.id;
    });

    reply.status(201);
    return getAccountDto(db, budgetId, accountId);
  });

  app.patch<AccountParams>(`${base}/:accountId`, { preHandler: editor }, async (request) => {
    const input = updateAccountSchema.parse(request.body);
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const budgetId = request.budget!.id;
    const { accountId } = request.params;
    const current = await getAccountDto(db, budgetId, accountId);
    if (input.closed === true && !current.closed && current.balance !== 0) {
      throw badRequest(
        "Aby zamknąć konto, jego saldo musi wynosić zero. Przenieś środki przelewem.",
        "balance_not_zero",
      );
    }
    await db.transaction(async (tx) => {
      await tx
        .update(accounts)
        .set(input)
        .where(and(eq(accounts.id, accountId), eq(accounts.budgetId, budgetId)));
      if (input.name !== undefined) {
        await tx
          .update(categories)
          .set({ name: input.name })
          .where(
            and(eq(categories.budgetId, budgetId), eq(categories.paymentAccountId, accountId)),
          );
      }
      await audit(tx, {
        budgetId,
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        userId: request.user!.id,
        action: "account.update",
        entityType: "account",
        entityId: accountId,
        data: input,
      });
    });
    return getAccountDto(db, budgetId, accountId);
  });

  app.delete<AccountParams>(
    `${base}/:accountId`,
    { preHandler: editor },
    async (request, reply) => {
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      const { accountId } = request.params;
      const account = await getAccountDto(db, budgetId, accountId);
      if (await accountHasTransfers(db, accountId)) {
        throw conflict(
          "To konto ma przelewy z innymi kontami. Zamknij je zamiast usuwać.",
          "account_has_transfers",
        );
      }
      await db.transaction(async (tx) => {
        const [payment] = await tx
          .select({ groupId: categories.groupId })
          .from(categories)
          .where(
            and(eq(categories.budgetId, budgetId), eq(categories.paymentAccountId, accountId)),
          );
        if (payment) {
          await tx
            .delete(categoryGroups)
            .where(
              and(eq(categoryGroups.budgetId, budgetId), eq(categoryGroups.id, payment.groupId)),
            );
        }
        await tx.delete(accounts).where(eq(accounts.id, accountId));
        await audit(tx, {
          budgetId,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "account.delete",
          entityType: "account",
          entityId: accountId,
          data: { name: account.name },
        });
      });
      return reply.status(204).send();
    },
  );

  /**
   * Reconciliation: the user confirms the bank's cleared balance. Uncleared transactions the
   * user ticked as already at the bank are cleared first; a remaining difference is booked as
   * an adjustment, then all cleared transactions become reconciled (locked).
   */
  app.post<AccountParams>(
    `${base}/:accountId/reconcile`,
    { preHandler: editor },
    async (request): Promise<ReconcileResultDto> => {
      const input = reconcileAccountSchema.parse(request.body);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budgetId = request.budget!.id;
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const userId = request.user!.id;
      const { accountId } = request.params;

      const adjustment = await db.transaction(async (tx) => {
        await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, accountId), eq(accounts.budgetId, budgetId)))
          .for("update");
        const before = await getAccountDto(tx, budgetId, accountId);
        if (before.closed) throw badRequest("To konto jest zamknięte", "account_closed");

        const clearIds = [...new Set(input.clearTransactionIds ?? [])];
        if (clearIds.length > 0) {
          const scope = and(
            inArray(transactions.id, clearIds),
            eq(transactions.budgetId, budgetId),
            eq(transactions.accountId, accountId),
            eq(transactions.cleared, "uncleared"),
          );
          const found = await tx.select({ id: transactions.id }).from(transactions).where(scope);
          if (found.length !== clearIds.length) {
            throw badRequest(
              "Niektóre transakcje zmieniły się w międzyczasie. Odśwież i spróbuj ponownie",
              "reconcile_stale",
            );
          }
          await tx.update(transactions).set({ cleared: "cleared" }).where(scope);
        }
        const account = clearIds.length > 0 ? await getAccountDto(tx, budgetId, accountId) : before;

        const diff = input.balance - account.clearedBalance;
        if (diff !== 0) {
          await tx.insert(transactions).values({
            budgetId,
            accountId,
            date: input.date ?? todayIso(),
            amount: diff,
            payeeId: await systemPayeeId(tx, budgetId, "reconciliation"),
            categoryId: account.onBudget ? await inflowCategoryId(tx, budgetId) : null,
            cleared: "reconciled",
            createdBy: userId,
          });
        }
        await tx
          .update(transactions)
          .set({ cleared: "reconciled" })
          .where(and(eq(transactions.accountId, accountId), eq(transactions.cleared, "cleared")));
        await tx
          .update(accounts)
          .set({ lastReconciledAt: new Date() })
          .where(eq(accounts.id, accountId));
        await audit(tx, {
          budgetId,
          userId,
          action: "account.reconcile",
          entityType: "account",
          entityId: accountId,
          data: { balance: input.balance, adjustment: diff, cleared: clearIds },
        });
        return diff;
      });

      return { account: await getAccountDto(db, budgetId, accountId), adjustment };
    },
  );
}
