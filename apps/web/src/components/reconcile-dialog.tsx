import { type AccountDto, formatMoney } from "@envelopr/shared";
import { useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { currentLocale } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { budgetQuery, useReconcileAccount } from "@/lib/queries";

/** YNAB-style reconciliation: confirm the bank's cleared balance or enter it. */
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
  const reconcile = useReconcileAccount(budgetId);
  const [mode, setMode] = useState<"ask" | "enter">("ask");
  const [text, setText] = useState("");
  const fmt = (minor: number) => formatMoney(minor, budget.currency, { locale: currentLocale() });

  const entered = parseAmountInput(text, budget.currency);
  const valid = entered !== null && !Number.isNaN(entered);
  const diff = valid ? entered - account.clearedBalance : 0;

  async function run(balance: number) {
    try {
      const result = await reconcile.mutateAsync({ id: account.id, balance });
      toast.success(
        result.adjustment === 0
          ? t("accounts.reconciled")
          : `${t("accounts.reconciled")} · ${fmt(result.adjustment)}`,
      );
      onOpenChange(false);
      setMode("ask");
      setText("");
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setMode("ask");
      }}
      title={t("accounts.reconcileTitle")}
      className="sm:max-w-md"
    >
      <div className="grid gap-4 pb-2">
        <p className="text-sm text-muted-foreground">{t("accounts.reconcileHint")}</p>
        {mode === "ask" ? (
          <>
            <p className="text-base">
              {t("accounts.reconcileQuestion", { amount: fmt(account.clearedBalance) })}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => setMode("enter")}>
                {t("accounts.reconcileNo")}
              </Button>
              <Button onClick={() => run(account.clearedBalance)} disabled={reconcile.isPending}>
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
                placeholder={fmt(account.clearedBalance)}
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
