import { type AccountDto, formatMoney, type TransactionDto, todayIso } from "@envelopr/shared";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Money } from "@/components/money";
import { MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { currentLocale } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { formatDate, useLedgerLookups } from "@/lib/ledger";
import { budgetQuery, unclearedTransactionsQuery, useReconcileAccount } from "@/lib/queries";

const EMPTY: TransactionDto[] = [];

/**
 * YNAB-style reconciliation: confirm the bank's cleared balance or enter it. Uncleared
 * transactions are listed first, so ones already at the bank get cleared instead of being
 * counted a second time through the adjustment.
 */
export function ReconcileDialog({
  budgetId,
  account,
  open,
  onOpenChange,
}: {
  budgetId: string;
  account: AccountDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const uncleared =
    useQuery({ ...unclearedTransactionsQuery(budgetId, account.id), enabled: open }).data?.items ??
    EMPTY;
  const lookups = useLedgerLookups(budgetId);
  const reconcile = useReconcileAccount(budgetId);
  const [mode, setMode] = useState<"ask" | "enter">("ask");
  const [text, setText] = useState("");
  /** Ids whose tick differs from the default (past and today ticked, future unticked). */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const fmt = (minor: number) => formatMoney(minor, budget.currency, { locale: currentLocale() });

  const today = todayIso();
  const isTicked = (tx: TransactionDto) => tx.date <= today !== toggled.has(tx.id);
  const ticked = uncleared.filter(isTicked);
  const clearedAfter = ticked.reduce((sum, tx) => sum + tx.amount, account.clearedBalance);

  const entered = parseAmountInput(text, budget.currency);
  const valid = entered !== null && !Number.isNaN(entered);
  const diff = valid ? entered - clearedAfter : 0;

  function reset() {
    setMode("ask");
    setText("");
    setToggled(new Set());
  }

  function toggle(id: string) {
    setToggled((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function run(balance: number) {
    try {
      const result = await reconcile.mutateAsync({
        id: account.id,
        balance,
        clearTransactionIds: ticked.map((tx) => tx.id),
      });
      toast.success(
        result.adjustment === 0
          ? t("accounts.reconciled")
          : `${t("accounts.reconciled")} · ${fmt(result.adjustment)}`,
      );
      onOpenChange(false);
      reset();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
      title={t("accounts.reconcileTitle")}
      className="sm:max-w-md"
    >
      <div className="grid gap-4 pb-2">
        {uncleared.length > 0 ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">
              {t("accounts.reconcileUncleared", { count: uncleared.length })}
            </legend>
            <p className="text-sm text-muted-foreground">{t("accounts.reconcileUnclearedHint")}</p>
            <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border">
              {uncleared.map((tx) => {
                const id = `reconcile-${tx.id}`;
                const label = lookups.payeeLabel(tx) || lookups.transactionCategory(tx);
                return (
                  <li key={tx.id}>
                    <label
                      htmlFor={id}
                      className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm"
                    >
                      <Checkbox
                        id={id}
                        checked={isTicked(tx)}
                        onCheckedChange={() => toggle(tx.id)}
                      />
                      <span className="w-14 shrink-0 text-xs text-muted-foreground">
                        {formatDate(tx.date)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      <Money budgetId={budgetId} value={tx.amount} className="shrink-0" />
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ) : (
          <p className="text-sm text-muted-foreground">{t("accounts.reconcileHint")}</p>
        )}
        {mode === "ask" ? (
          <>
            <p className="text-base">
              {t("accounts.reconcileQuestion", { amount: fmt(clearedAfter) })}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => setMode("enter")}>
                {t("accounts.reconcileNo")}
              </Button>
              <Button onClick={() => run(clearedAfter)} disabled={reconcile.isPending}>
                {t("accounts.reconcileYes")}
              </Button>
            </div>
          </>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (valid) void run(entered);
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="reconcile-balance">{t("accounts.reconcileBalance")}</Label>
              <MoneyInput
                id="reconcile-balance"
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={fmt(clearedAfter)}
              />
              {valid && diff !== 0 && (
                <p className="text-sm text-muted-foreground">
                  {t("accounts.reconcileAdjustment", { amount: fmt(diff) })}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setMode("ask")}>
                {t("common.back")}
              </Button>
              <Button type="submit" disabled={!valid || reconcile.isPending}>
                {t("accounts.reconcile")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </ResponsiveModal>
  );
}
