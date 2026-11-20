import type { ClearedStatus, TransactionDto } from "@envelopr/shared";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Circle, CircleCheck, Lock, Receipt, SearchX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Money } from "@/components/money";
import { useQuickAdd } from "@/components/quick-add";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api";
import { formatDate, type LedgerLookups, useLedgerLookups } from "@/lib/ledger";
import {
  type TransactionFilters,
  transactionsQuery,
  useBulkCleared,
  useUpdateTransaction,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { initials } from "./user-avatar";

function ClearedToggle({
  budgetId,
  tx,
  canEdit,
}: {
  budgetId: string;
  tx: TransactionDto;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const update = useUpdateTransaction(budgetId);
  if (tx.cleared === "reconciled") {
    return (
      <span title={t("transactions.reconciledLocked")} className="inline-flex p-1">
        <Lock
          className="size-4 text-muted-foreground"
          aria-label={t("transactions.reconciledLocked")}
        />
      </span>
    );
  }
  const isCleared = tx.cleared === "cleared";
  const next: ClearedStatus = isCleared ? "uncleared" : "cleared";
  return (
    <button
      type="button"
      disabled={!canEdit || update.isPending}
      title={t("transactions.toggleCleared")}
      aria-label={t("transactions.toggleCleared")}
      aria-pressed={isCleared}
      onClick={(e) => {
        e.stopPropagation();
        update
          .mutateAsync({ id: tx.id, cleared: next })
          .catch((err) => toast.error(errorMessage(err, t("common.error"))));
      }}
      className="inline-flex rounded-full p-1 hover:bg-accent disabled:pointer-events-none"
    >
      {isCleared ? (
        <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <Circle className="size-4 text-muted-foreground/60" />
      )}
    </button>
  );
}

function AuthorBadge({ name }: { name: string }) {
  const { t } = useTranslation();
  return (
    <span
      title={t("transactions.addedBy", { name })}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground"
    >
      {initials(name)}
    </span>
  );
}

function CategoryCell({ tx, lookups }: { tx: TransactionDto; lookups: LedgerLookups }) {
  const label = lookups.transactionCategory(tx);
  const missing = !tx.categoryId && label && tx.subtransactions.length === 0;
  return <span className={cn(missing && "text-amber-600 dark:text-amber-400")}>{label}</span>;
}

interface TransactionListProps {
  budgetId: string;
  filters?: TransactionFilters;
  /** Show the account column (all-accounts register). */
  showAccount?: boolean;
  canEdit: boolean;
  /** Controlled selection mode (the register toggles it from the phone top bar). */
  selecting?: boolean;
  onSelectingChange?: (selecting: boolean) => void;
}

export function TransactionList({
  budgetId,
  filters = {},
  showAccount = false,
  canEdit,
  selecting: selectingProp,
  onSelectingChange,
}: TransactionListProps) {
  const { t } = useTranslation();
  const lookups = useLedgerLookups(budgetId);
  const quickAdd = useQuickAdd();
  const bulk = useBulkCleared(budgetId);
  const [selectingState, setSelectingState] = useState(false);
  // The register page controls selection from the phone top bar.
  const selecting = selectingProp ?? selectingState;
  const setSelecting = onSelectingChange ?? setSelectingState;
  const [selection, setSelection] = useState<string[]>([]);
  const query = useInfiniteQuery(transactionsQuery(budgetId, filters));
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const open = (tx: TransactionDto) => canEdit && quickAdd.open({ transaction: tx });

  if (query.isPending) {
    return (
      <div className="grid gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }
  // With saved data (e.g. offline) keep showing it; the banner explains the connection.
  if (query.isError && !query.data) {
    return (
      <p className="text-sm text-destructive">{errorMessage(query.error, t("common.error"))}</p>
    );
  }
  if (items.length === 0) {
    return filters.q ? (
      <EmptyState icon={SearchX} title={t("transactions.emptySearch")} />
    ) : (
      <EmptyState
        icon={Receipt}
        title={t("transactions.empty")}
        description={canEdit ? t("transactions.emptyHint") : undefined}
        action={
          canEdit && quickAdd.available ? (
            <Button onClick={() => quickAdd.open({ accountId: filters.accountId })}>
              {t("transactions.add")}
            </Button>
          ) : undefined
        }
      />
    );
  }

  const transactionIds = new Set(
    items.filter((tx) => tx.cleared !== "reconciled").map((tx) => tx.id),
  );
  const selected = selection.filter((id) => transactionIds.has(id));

  function toggle(id: string, checked: boolean) {
    setSelection((previous) => {
      const shown = previous.filter((item) => transactionIds.has(item) && item !== id);
      return checked ? [...shown, id].slice(0, 100) : shown;
    });
  }

  function checkbox(tx: TransactionDto) {
    return (
      <Checkbox
        checked={selected.includes(tx.id)}
        disabled={
          bulk.isPending ||
          tx.cleared === "reconciled" ||
          (selected.length >= 100 && !selected.includes(tx.id))
        }
        aria-label={t("bulk.selectTransaction", {
          name: lookups.payeeLabel(tx) || formatDate(tx.date),
        })}
        onClick={(event) => event.stopPropagation()}
        onCheckedChange={(checked) => toggle(tx.id, checked === true)}
      />
    );
  }

  async function apply(cleared: "cleared" | "uncleared") {
    try {
      await bulk.mutateAsync({ ids: selected, cleared });
      setSelection([]);
      setSelecting(false);
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  const byDate = Map.groupBy(items, (tx) => tx.date);

  return (
    <div className="grid gap-4">
      {canEdit && (
        <div
          className={cn(
            "flex-wrap items-center gap-2",
            // On phones the register page toggles selection from the top bar.
            onSelectingChange && !selecting ? "hidden md:flex" : "flex",
          )}
        >
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSelecting(!selecting);
              setSelection([]);
            }}
            disabled={bulk.isPending}
          >
            {t(selecting ? "common.cancel" : "bulk.select")}
          </Button>
          {selecting && (
            <>
              <span className="text-sm text-muted-foreground" role="status">
                {t("bulk.selected", { count: selected.length })}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={!selected.length || bulk.isPending}
                onClick={() => void apply("cleared")}
              >
                {t("bulk.markCleared")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!selected.length || bulk.isPending}
                onClick={() => void apply("uncleared")}
              >
                {t("bulk.markUncleared")}
              </Button>
            </>
          )}
        </div>
      )}
      {/* Desktop table */}
      <div className="hidden overflow-hidden rounded-xl border md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              {canEdit && selecting && (
                <th className="w-8 px-2 py-2">
                  <span className="sr-only">{t("bulk.select")}</span>
                </th>
              )}
              <th className="w-8 px-2 py-2">
                <span className="sr-only">{t("transactions.cleared")}</span>
              </th>
              <th className="w-24 px-2 py-2 font-medium">{t("transactions.columns.date")}</th>
              {showAccount && (
                <th className="px-2 py-2 font-medium">{t("transactions.columns.account")}</th>
              )}
              <th className="px-2 py-2 font-medium">{t("transactions.columns.payee")}</th>
              <th className="px-2 py-2 font-medium">{t("transactions.columns.category")}</th>
              <th className="px-2 py-2 font-medium">{t("transactions.columns.memo")}</th>
              <th className="px-2 py-2 text-right font-medium">
                {t("transactions.columns.amount")}
              </th>
              <th className="w-9 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((tx) => (
              <tr
                key={tx.id}
                onClick={() => open(tx)}
                className={cn(
                  "border-t transition-colors",
                  canEdit && "cursor-pointer hover:bg-accent/50",
                )}
              >
                {canEdit && selecting && <td className="px-2 py-1.5">{checkbox(tx)}</td>}
                <td className="px-2 py-1.5">
                  <ClearedToggle budgetId={budgetId} tx={tx} canEdit={canEdit} />
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">
                  {formatDate(tx.date)}
                </td>
                {showAccount && (
                  <td className="max-w-40 truncate px-2 py-1.5">
                    {lookups.accountById.get(tx.accountId)?.name}
                  </td>
                )}
                <td className="max-w-48 truncate px-2 py-1.5 font-medium">
                  {tx.transferAccountId && (
                    <ArrowLeftRight className="mr-1 inline size-3.5 text-muted-foreground" />
                  )}
                  {lookups.payeeLabel(tx)}
                </td>
                <td className="max-w-48 truncate px-2 py-1.5">
                  <CategoryCell tx={tx} lookups={lookups} />
                </td>
                <td className="max-w-56 truncate px-2 py-1.5 text-muted-foreground">{tx.memo}</td>
                <td className="px-2 py-1.5 text-right">
                  <Money budgetId={budgetId} value={tx.amount} />
                </td>
                <td className="px-2 py-1.5">
                  {tx.createdBy && <AuthorBadge name={tx.createdBy.name} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile list grouped by day */}
      <div className="grid gap-3 md:hidden">
        {[...byDate].map(([date, txs]) => (
          <section key={date}>
            <h3 className="mb-1 px-1 text-xs font-medium text-muted-foreground first-letter:uppercase">
              {formatDate(date, "long")}
            </h3>
            <ul className="flat-mobile divide-y overflow-hidden rounded-xl border bg-card">
              {txs.map((tx) => (
                <li key={tx.id} className="flex items-center gap-1 pl-3">
                  {canEdit && selecting && checkbox(tx)}
                  <ClearedToggle budgetId={budgetId} tx={tx} canEdit={canEdit} />
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => open(tx)}
                    className="flex min-w-0 flex-1 items-center gap-2 py-2 pr-3 text-left active:bg-accent/50 disabled:cursor-default"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-medium">
                        {lookups.payeeLabel(tx)}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        <CategoryCell tx={tx} lookups={lookups} />
                        {showAccount && <> · {lookups.accountById.get(tx.accountId)?.name}</>}
                        {tx.memo && <> · {tx.memo}</>}
                      </div>
                    </div>
                    <Money
                      budgetId={budgetId}
                      value={tx.amount}
                      className="text-[15px] font-medium"
                    />
                    {tx.createdBy && <AuthorBadge name={tx.createdBy.name} />}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {query.hasNextPage && (
        <Button
          variant="outline"
          className="justify-self-center"
          onClick={() => query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
        >
          {t("transactions.loadMore")}
        </Button>
      )}
    </div>
  );
}
