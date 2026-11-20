import { createHash } from "node:crypto";
import { currencyDecimals, statementImportSchema } from "@envelopr/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import type { DbOrTx } from "../db/index.ts";
import {
  accounts,
  auditLog,
  budgetMembers,
  budgets,
  categories,
  categoryGroups,
  categoryMonths,
  payees,
  schedules,
  subtransactions,
  transactions,
} from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, notFound } from "../lib/errors.ts";
import { createTransaction } from "../services/ledger.ts";

type Params = { Params: { budgetId: string } };

/** Statement rows match existing transactions with the same amount up to this many days apart. */
const MATCH_WINDOW_DAYS = 10;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** The candidate with the same amount and the nearest date; the oldest one wins a tie. */
function closestMatch<T extends { date: string; amount: number }>(
  candidates: T[],
  date: string,
  amount: number,
) {
  let best: T | undefined;
  let bestDistance = MATCH_WINDOW_DAYS + 1;
  for (const candidate of candidates) {
    if (candidate.amount !== amount) continue;
    const distance = Math.abs(dayNumber(candidate.date) - dayNumber(date));
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function csvCell(value: string | number | null) {
  if (typeof value === "number") return String(value);
  const content = value ?? "";
  // Keep imported text from being interpreted as a spreadsheet formula.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: spreadsheets can ignore leading control characters
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(content) ? `'${content}` : content;
  return `"${safe.replaceAll('"', '""')}"`;
}

function decimalAmount(amount: number, digits: number) {
  if (!digits) return amount;
  const text = String(Math.abs(amount)).padStart(digits + 1, "0");
  return `${amount < 0 ? "-" : ""}${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

function getRegister(db: DbOrTx, id: string) {
  return db
    .select()
    .from(transactions)
    .where(eq(transactions.budgetId, id))
    .orderBy(asc(transactions.date), asc(transactions.id));
}

async function readBudget(db: DbOrTx, budgetId: string) {
  const [
    budgetRows,
    accountRows,
    groups,
    categoryRows,
    assignments,
    payeeRows,
    register,
    splits,
    scheduleRows,
  ] = await Promise.all([
    db.select().from(budgets).where(eq(budgets.id, budgetId)),
    db.select().from(accounts).where(eq(accounts.budgetId, budgetId)),
    db.select().from(categoryGroups).where(eq(categoryGroups.budgetId, budgetId)),
    db.select().from(categories).where(eq(categories.budgetId, budgetId)),
    db
      .select({
        categoryId: categoryMonths.categoryId,
        month: categoryMonths.month,
        assigned: categoryMonths.assigned,
        version: categoryMonths.version,
      })
      .from(categoryMonths)
      .innerJoin(categories, eq(categories.id, categoryMonths.categoryId))
      .where(eq(categories.budgetId, budgetId)),
    db.select().from(payees).where(eq(payees.budgetId, budgetId)),
    getRegister(db, budgetId),
    db
      .select({
        id: subtransactions.id,
        transactionId: subtransactions.transactionId,
        categoryId: subtransactions.categoryId,
        amount: subtransactions.amount,
        memo: subtransactions.memo,
        sortOrder: subtransactions.sortOrder,
      })
      .from(subtransactions)
      .innerJoin(transactions, eq(transactions.id, subtransactions.transactionId))
      .where(eq(transactions.budgetId, budgetId))
      .orderBy(subtransactions.sortOrder),
    db.select().from(schedules).where(eq(schedules.budgetId, budgetId)),
  ]);
  const budget = budgetRows[0];
  if (!budget) throw notFound("Nie znaleziono budżetu");
  return {
    budget,
    accounts: accountRows,
    categoryGroups: groups,
    categories: categoryRows,
    assignments,
    payees: payeeRows,
    transactions: register,
    subtransactions: splits,
    schedules: scheduleRows,
  };
}

export async function dataRoutes(
  app: FastifyInstance,
  { db, guards }: AppDeps & { guards: Guards },
) {
  const base = "/api/budgets/:budgetId/data";

  app.post<Params>(
    `${base}/import`,
    {
      preHandler: guards.requireBudgetRole("editor"),
      bodyLimit: 5 * 1024 * 1024,
    },
    async (request) => {
      const { accountId, rows } = statementImportSchema.parse(request.body);
      const { budgetId } = request.params;
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const userId = request.user!.id;
      return db.transaction(async (tx) => {
        const [account] = await tx
          .select({ closed: accounts.closed })
          .from(accounts)
          .where(and(eq(accounts.budgetId, budgetId), eq(accounts.id, accountId)))
          .for("update");
        if (!account) throw notFound("Nie znaleziono konta");
        if (account.closed) throw badRequest("To konto jest zamknięte", "account_closed");
        const stored = await tx
          .select({
            id: transactions.id,
            date: transactions.date,
            amount: transactions.amount,
            importId: transactions.importId,
            cleared: transactions.cleared,
          })
          .from(transactions)
          .where(and(eq(transactions.budgetId, budgetId), eq(transactions.accountId, accountId)))
          .orderBy(asc(transactions.createdAt), asc(transactions.id));
        const existing = new Set(stored.map((transaction) => transaction.importId));
        // Transactions entered by hand or posted by a schedule that a statement row can confirm.
        const candidates = stored.filter(
          (transaction) =>
            transaction.importId === null || transaction.importId.startsWith("schedule:"),
        );
        const occurrences = new Map<string, number>();
        let imported = 0;
        let matched = 0;
        for (const { externalId, ...row } of rows) {
          const key = JSON.stringify(
            externalId ?? [row.date, row.amount, row.payeeName ?? "", row.memo ?? ""],
          );
          const hash = createHash("sha256").update(key).digest("hex");
          const occurrence = (occurrences.get(hash) ?? 0) + 1;
          occurrences.set(hash, occurrence);
          const importId = externalId ? `csv:id:${hash}` : `csv:row:${hash}:${occurrence}`;
          if (existing.has(importId)) continue;
          existing.add(importId);
          const match = closestMatch(candidates, row.date, row.amount);
          if (match) {
            candidates.splice(candidates.indexOf(match), 1);
            await tx
              .update(transactions)
              .set({
                importId,
                cleared: match.cleared === "uncleared" ? "cleared" : match.cleared,
              })
              .where(eq(transactions.id, match.id));
            matched++;
            continue;
          }
          await createTransaction(
            tx,
            budgetId,
            userId,
            { ...row, accountId, cleared: "cleared" },
            { source: "csv", importId },
          );
          imported++;
        }
        const skipped = rows.length - imported - matched;
        if (imported || matched)
          await audit(tx, {
            budgetId,
            userId,
            action: "transaction.import",
            entityType: "account",
            entityId: accountId,
            data: { imported, matched, skipped },
          });
        return { imported, matched, skipped };
      });
    },
  );

  app.get<Params>(
    `${base}/budget.json`,
    { preHandler: guards.requireBudgetRole("viewer") },
    async (request, reply) => {
      const data = await db.transaction((tx) => readBudget(tx, request.params.budgetId), {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      });
      return reply
        .header("Cache-Control", "no-store")
        .header("Content-Disposition", 'attachment; filename="envelopr-budget.json"')
        .send({ version: 1, ...data });
    },
  );

  app.get<Params>(
    `${base}/backup.json`,
    { preHandler: guards.requireBudgetRole("owner") },
    async (request, reply) => {
      const { budgetId } = request.params;
      const snapshot = await db.transaction(
        async (tx) => {
          const data = await readBudget(tx, budgetId);
          const members = await tx
            .select()
            .from(budgetMembers)
            .where(eq(budgetMembers.budgetId, budgetId));
          const history = await tx.select().from(auditLog).where(eq(auditLog.budgetId, budgetId));
          return { ...data, members, history };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      return reply
        .header("Cache-Control", "no-store")
        .header("Content-Disposition", 'attachment; filename="envelopr-backup.json"')
        .send({ version: 1, exportedAt: new Date().toISOString(), ...snapshot });
    },
  );

  app.get<Params>(
    `${base}/transactions.csv`,
    { preHandler: guards.requireBudgetRole("viewer") },
    async (request, reply) => {
      const data = await db.transaction((tx) => readBudget(tx, request.params.budgetId), {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      });
      const accountNames = new Map(data.accounts.map(({ id, name }) => [id, name]));
      const categoryNames = new Map(data.categories.map(({ id, name }) => [id, name]));
      const payeeNames = new Map(data.payees.map(({ id, name }) => [id, name]));
      const byParent = Map.groupBy(data.subtransactions, (line) => line.transactionId);
      const digits = currencyDecimals(data.budget.currency);
      const rows: Array<Array<string | number | null>> = [
        [
          "Type",
          "Date",
          "Account",
          "Amount",
          "Currency",
          "Payee",
          "Category",
          "Memo",
          "Cleared",
          "Transfer account",
          "Transaction ID",
          "Import ID",
        ],
      ];
      for (const row of data.transactions) {
        const append = (
          type: string,
          amount: number,
          categoryId: string | null,
          memo: string | null,
        ) => {
          const values = [
            type,
            row.date,
            accountNames.get(row.accountId) ?? "",
            decimalAmount(amount, digits),
            data.budget.currency,
            payeeNames.get(row.payeeId ?? "") ?? "",
            categoryNames.get(categoryId ?? "") ?? "",
            memo,
            row.cleared,
            accountNames.get(row.transferAccountId ?? "") ?? "",
            row.id,
            row.importId,
          ];
          rows.push(values);
        };
        // A split parent total would double-count the amounts in its lines.
        const lines = byParent.get(row.id);
        if (lines?.length) {
          for (const line of lines)
            append("split", line.amount, line.categoryId, line.memo ?? row.memo);
        } else {
          append(
            row.transferAccountId ? "transfer" : "transaction",
            row.amount,
            row.categoryId,
            row.memo,
          );
        }
      }
      return reply
        .type("text/csv; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header("Content-Disposition", 'attachment; filename="envelopr-transactions.csv"')
        .send(
          `\uFEFF${rows
            .map((row) =>
              row
                .map((value, index) =>
                  index === 3 && (typeof value === "number" || /^-?\d+\.\d+$/.test(value ?? ""))
                    ? value
                    : csvCell(value),
                )
                .join(","),
            )
            .join("\r\n")}\r\n`,
        );
    },
  );
}
