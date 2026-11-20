import type { CategoryDto } from "@envelopr/shared";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatAmountInput, MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { currentLocale } from "@/i18n";
import { useMoney } from "@/lib/ledger";

export function GoalProgress({
  budgetId,
  goal,
  assigned,
}: {
  budgetId: string;
  goal: number;
  assigned: number;
}) {
  const { t } = useTranslation();
  const format = useMoney(budgetId);
  const progress = Math.min(goal, Math.max(0, assigned));
  const label = t(assigned >= goal ? "goals.funded" : "goals.remaining", {
    amount: format(assigned >= goal ? goal : goal - assigned),
  });
  return (
    <div className="col-span-3 flex items-center gap-2 text-right text-xs text-muted-foreground sm:col-start-2">
      <progress
        className="h-1.5 min-w-0 flex-1 accent-primary"
        max={goal}
        value={progress}
        aria-label={label}
      />
      <span>{label}</span>
    </div>
  );
}

export function CategoryGoalDialog({
  category,
  currency,
  onApply,
  onClose,
}: {
  category: CategoryDto;
  currency: string;
  onApply: (amount: number | null) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(
    category.monthlyGoal ? formatAmountInput(category.monthlyGoal, currency, currentLocale()) : "",
  );
  const [busy, setBusy] = useState(false);
  const value = parseAmountInput(amount, currency);
  const valid = value !== null && Number.isSafeInteger(value) && value > 0;

  async function apply(next: number | null) {
    setBusy(true);
    try {
      await onApply(next);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (valid && !busy) await apply(value);
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${t("goals.title")} · ${category.name}`}
    >
      <form className="grid gap-4 pb-2" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">{t("goals.hint")}</p>
        <div className="grid gap-1.5">
          <Label htmlFor="category-goal">{t("goals.monthlyAmount")}</Label>
          <MoneyInput
            id="category-goal"
            autoFocus
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-invalid={amount.trim() ? !valid : undefined}
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {category.monthlyGoal !== null && (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void apply(null)}>
              {t("goals.remove")}
            </Button>
          )}
          <Button type="submit" disabled={busy || !valid}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}
