import {
  addMonths,
  type CategoryDto,
  currentMonth,
  isMonth,
  monthsBetween,
} from "@envelopr/shared";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatAmountInput, MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { currentLocale } from "@/i18n";
import { formatMonthLabel, useMoney } from "@/lib/ledger";
import { cn } from "@/lib/utils";

export function GoalProgress({
  budgetId,
  goal,
  assigned,
  category,
}: {
  budgetId: string;
  /** What the goal asks for this month (0 when a dated goal is already funded). */
  goal: number;
  assigned: number;
  category?: Pick<CategoryDto, "goalTarget" | "goalMonth">;
}) {
  const { t } = useTranslation();
  const format = useMoney(budgetId);
  const progress = Math.min(goal, Math.max(0, assigned));
  const funded = assigned >= goal;
  const dated = category?.goalMonth && category.goalTarget;
  let label = t(funded ? "goals.funded" : "goals.remaining", {
    amount: format(funded ? goal : goal - assigned),
  });
  if (dated) {
    const target = t("goals.byLabel", {
      amount: format(category.goalTarget ?? 0),
      month: formatMonthLabel(category.goalMonth ?? ""),
    });
    label = goal === 0 ? `${t("goals.reached")} · ${target}` : `${label} · ${target}`;
  }
  return (
    <div className="col-span-3 flex items-center gap-2 text-right text-xs text-muted-foreground sm:col-start-2">
      <progress
        className="h-1.5 min-w-0 flex-1 accent-primary"
        max={Math.max(goal, 1)}
        value={goal === 0 ? 1 : progress}
        aria-label={label}
      />
      <span>{label}</span>
    </div>
  );
}

export type GoalChange =
  | { monthlyGoal: number }
  | { goalTarget: number; goalMonth: string }
  | { monthlyGoal: null; goalTarget: null; goalMonth: null };

export function CategoryGoalDialog({
  category,
  currency,
  onApply,
  onClose,
}: {
  category: CategoryDto;
  currency: string;
  onApply: (change: GoalChange) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = currentLocale();
  const [kind, setKind] = useState<"monthly" | "dated">(category.goalMonth ? "dated" : "monthly");
  const initial = category.goalMonth ? category.goalTarget : category.monthlyGoal;
  const [amount, setAmount] = useState(initial ? formatAmountInput(initial, currency, locale) : "");
  const [month, setMonth] = useState(category.goalMonth ?? addMonths(currentMonth(), 1));
  const [busy, setBusy] = useState(false);
  const value = parseAmountInput(amount, currency);
  const validMonth = isMonth(month) && month >= currentMonth();
  const valid =
    value !== null &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    (kind === "monthly" || validMonth);
  const hasGoal = category.monthlyGoal !== null || category.goalMonth !== null;

  async function apply(change: GoalChange) {
    setBusy(true);
    try {
      await onApply(change);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy || value === null) return;
    await apply(
      kind === "monthly" ? { monthlyGoal: value } : { goalTarget: value, goalMonth: month },
    );
  }

  const kinds = [
    { value: "monthly", label: t("goals.kindMonthly") },
    { value: "dated", label: t("goals.kindDated") },
  ] as const;

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${t("goals.title")} · ${category.name}`}
    >
      <form className="grid gap-4 pb-2" onSubmit={submit}>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("goals.kind")}>
          {kinds.map((item) => (
            <Button
              key={item.value}
              type="button"
              role="radio"
              aria-checked={kind === item.value}
              variant="outline"
              className={cn(kind === item.value && "border-primary bg-primary/10")}
              onClick={() => setKind(item.value)}
            >
              {item.label}
            </Button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          {t(kind === "monthly" ? "goals.hint" : "goals.hintDated")}
        </p>
        <div className="grid gap-1.5">
          <Label htmlFor="category-goal">
            {t(kind === "monthly" ? "goals.monthlyAmount" : "goals.targetAmount")}
          </Label>
          <MoneyInput
            id="category-goal"
            autoFocus
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-invalid={amount.trim() ? value === null || !(value > 0) : undefined}
          />
        </div>
        {kind === "dated" && (
          <div className="grid gap-1.5">
            <Label htmlFor="category-goal-month">{t("goals.targetMonth")}</Label>
            <Input
              id="category-goal-month"
              type="month"
              min={currentMonth()}
              value={month}
              onChange={(event) => setMonth(event.target.value)}
              aria-invalid={!validMonth}
            />
            {validMonth && value !== null && value > 0 && (
              <p className="text-sm text-muted-foreground">
                {t("goals.perMonth", {
                  amount: formatAmountInput(
                    Math.ceil(value / (monthsBetween(currentMonth(), month) + 1)),
                    currency,
                    locale,
                  ),
                  count: monthsBetween(currentMonth(), month) + 1,
                })}
              </p>
            )}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {hasGoal && (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => void apply({ monthlyGoal: null, goalTarget: null, goalMonth: null })}
            >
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
