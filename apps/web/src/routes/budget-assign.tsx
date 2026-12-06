import {
  addMonths,
  type BudgetMonthDto,
  budgetPermissions,
  type CategoryDto,
  type UpdateAssignmentsInput,
} from "@envelopr/shared";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, TriangleAlert, Zap } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AssignedInput,
  CoverOverspendingDialog,
  MoveMoneyDialog,
  ReadyToAssignDialog,
} from "@/components/budget-assignment";
import { MobileBar } from "@/components/mobile-bar";
import { Money } from "@/components/money";
import { MonthSwitcher } from "@/components/month-switcher";
import { Button } from "@/components/ui/button";
import { useHotkey } from "@/hooks/use-hotkey";
import { ApiError, errorMessage } from "@/lib/api";
import { formatMonthLabel, useMoney } from "@/lib/ledger";
import {
  budgetMonthQuery,
  budgetQuery,
  categoriesQuery,
  useBulkAssignments,
  useUpdateAssignments,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

type CategoryMonth = BudgetMonthDto["categories"][string];
type Change = { categoryId: string; assigned: number; version: string | null };

interface QuickAction {
  key: "overspent" | "goals" | "lastAssigned" | "lastSpent";
  changes: Change[];
  total: number;
}

/** Quick ways to fill the month, each a set of new assigned amounts (only increases). */
function quickActions(
  categories: CategoryDto[],
  current: BudgetMonthDto,
  previous: BudgetMonthDto | undefined,
): QuickAction[] {
  const build = (key: QuickAction["key"], target: (c: CategoryDto, m: CategoryMonth) => number) => {
    const changes: Change[] = [];
    let total = 0;
    for (const category of categories) {
      const month = current.categories[category.id];
      if (!month) continue;
      const assigned = target(category, month);
      if (assigned <= month.assigned) continue;
      changes.push({ categoryId: category.id, assigned, version: month.version });
      total += assigned - month.assigned;
    }
    return { key, changes, total };
  };
  const last = (id: string) => previous?.categories[id];
  return [
    build("overspent", (_, m) => (m.available < 0 ? m.assigned - m.available : m.assigned)),
    build("goals", (_, m) => Math.max(m.assigned, m.goal ?? 0)),
    build("lastAssigned", (c, m) =>
      m.assigned === 0 ? Math.max(0, last(c.id)?.assigned ?? 0) : m.assigned,
    ),
    build("lastSpent", (c, m) => Math.max(m.assigned, -(last(c.id)?.activity ?? 0))),
  ].filter((action) => action.changes.length > 0);
}

function ReadyToAssignBar({
  budgetId,
  month,
  onFix,
}: {
  budgetId: string;
  month?: BudgetMonthDto;
  onFix?: () => void;
}) {
  const { t } = useTranslation();
  const value = month?.readyToAssign;
  const done = value === 0;
  const over = value !== undefined && value < 0;
  return (
    <div
      className={cn(
        "sticky top-12 z-20 -mx-3 -mt-3 mb-3 flex items-center justify-between gap-3 border-b px-4 py-2 shadow-xs backdrop-blur md:top-0 md:mx-0 md:mt-0 md:mb-5 md:rounded-2xl md:border",
        over
          ? "border-destructive/40 bg-destructive/10"
          : done
            ? "border-emerald-300/60 bg-emerald-50/95 dark:bg-emerald-950/80"
            : "bg-background/95",
      )}
    >
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{t("ledger.readyToAssign")}</p>
        {month ? (
          <Money
            budgetId={budgetId}
            value={month.readyToAssign}
            colored={false}
            className={cn(
              "text-xl font-semibold tracking-tight sm:text-2xl",
              over && "text-destructive",
            )}
          />
        ) : (
          <span role="status" className="text-sm text-muted-foreground">
            {t("categories.loadingBudget")}
          </span>
        )}
      </div>
      <p
        role="status"
        className={cn(
          "flex items-center gap-1.5 text-right text-sm",
          over ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {done && <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />}
        {over && <TriangleAlert className="size-4" aria-hidden="true" />}
        {done ? (
          t("assign.allAssigned")
        ) : over ? (
          <span className="hidden sm:inline">{t("assign.overAssigned")}</span>
        ) : (
          <span className="hidden sm:inline">{t("assign.leftHint")}</span>
        )}
        {onFix && month && !done && (
          <Button size="sm" variant={over ? "destructive" : "default"} onClick={onFix}>
            {over ? t("assign.fix") : t("assign.give")}
          </Button>
        )}
      </p>
    </div>
  );
}

export function BudgetAssignPage({
  budgetId,
  initialMonth,
}: {
  budgetId: string;
  initialMonth: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const format = useMoney(budgetId);
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { data: groups } = useSuspenseQuery(categoriesQuery(budgetId));
  const [month, setMonth] = useState(initialMonth);
  const [moveFrom, setMoveFrom] = useState<CategoryDto | null>(null);
  const [coverFor, setCoverFor] = useState<CategoryDto | null>(null);
  const [fixingReady, setFixingReady] = useState(false);
  const current = useQuery(budgetMonthQuery(budgetId, month)).data;
  const previous = useQuery(budgetMonthQuery(budgetId, addMonths(month, -1))).data;
  const update = useUpdateAssignments(budgetId, month);
  const bulk = useBulkAssignments(budgetId, month);
  const { canEdit } = budgetPermissions(budget.role);

  const dialogOpen = Boolean(moveFrom || coverFor || fixingReady);
  useHotkey("ArrowLeft", () => setMonth((m) => addMonths(m, -1)), !dialogOpen);
  useHotkey("ArrowRight", () => setMonth((m) => addMonths(m, 1)), !dialogOpen);

  const paymentCategories = groups.flatMap((g) => g.categories.filter((c) => c.paymentAccountId));
  const sections = [
    ...(paymentCategories.length > 0
      ? [{ id: "cards", name: t("categories.cardPayments"), categories: paymentCategories }]
      : []),
    ...groups
      .filter((g) => !g.isSystem && !g.hidden)
      .map((g) => ({ ...g, categories: g.categories.filter((c) => !c.hidden) })),
  ].filter((section) => section.categories.length > 0);
  const categories = sections.flatMap((section) => section.categories);
  const actions = current && canEdit ? quickActions(categories, current, previous) : [];

  function failed(err: unknown) {
    toast.error(
      err instanceof ApiError && err.code === "assignment_conflict"
        ? t("categories.assignmentConflict")
        : errorMessage(err, t("common.error")),
    );
  }

  async function save(changes: UpdateAssignmentsInput) {
    try {
      await update.mutateAsync(changes);
      return true;
    } catch (err) {
      failed(err);
      return false;
    }
  }

  /** Puts the given categories back to their earlier amounts, using fresh versions. */
  async function restore(before: Map<string, number>) {
    const fresh = await qc.fetchQuery(budgetMonthQuery(budgetId, month));
    const changes = [...before].map(([categoryId, assigned]) => ({
      categoryId,
      assigned,
      version: fresh.categories[categoryId]?.version ?? null,
    }));
    await bulk.mutateAsync({ changes });
  }

  async function apply(action: QuickAction) {
    if (!current) return;
    const before = new Map(
      action.changes.map((c) => [c.categoryId, current.categories[c.categoryId]?.assigned ?? 0]),
    );
    try {
      await bulk.mutateAsync({ changes: action.changes });
      toast.success(t("assign.applied", { amount: format(action.total) }), {
        action: {
          label: t("transactions.undo"),
          onClick: () =>
            void restore(before)
              .then(() => toast.success(t("assign.undone")))
              .catch(failed),
        },
      });
    } catch (err) {
      failed(err);
    }
  }

  return (
    <>
      <MobileBar
        title={
          <span className="flex min-w-0 items-center gap-0.5">
            <Button asChild variant="ghost" size="icon-sm" aria-label={t("assign.back")}>
              <Link to="/budgets/$budgetId" params={{ budgetId }}>
                <ArrowLeft />
              </Link>
            </Button>
            <h1 className="truncate text-base font-semibold">{t("assign.title")}</h1>
          </span>
        }
        actions={
          <MonthSwitcher
            month={month}
            onChange={(delta) => setMonth((m) => addMonths(m, delta))}
            compact
          />
        }
      />
      <header className="mb-4 hidden items-center justify-between gap-2 md:flex">
        <div className="flex min-w-0 items-center gap-2">
          <Button asChild variant="ghost" size="icon" aria-label={t("assign.back")}>
            <Link to="/budgets/$budgetId" params={{ budgetId }}>
              <ArrowLeft />
            </Link>
          </Button>
          <h1 className="font-serif text-3xl tracking-tight">{t("assign.title")}</h1>
        </div>
        <div className="rounded-2xl border bg-card p-0.5 shadow-xs">
          <MonthSwitcher month={month} onChange={(delta) => setMonth((m) => addMonths(m, delta))} />
        </div>
      </header>

      <ReadyToAssignBar
        budgetId={budgetId}
        month={current}
        onFix={canEdit && categories.length > 0 ? () => setFixingReady(true) : undefined}
      />

      {actions.length > 0 && (
        <section
          aria-labelledby="quick-assign"
          className="flat-mobile mb-3 rounded-xl border bg-card p-3 shadow-xs sm:mb-4 sm:p-4"
        >
          <h2 id="quick-assign" className="mb-1 flex items-center gap-2 font-semibold">
            <Zap className="size-4 text-amber-500" aria-hidden="true" />
            {t("assign.quick")}
          </h2>
          <p className="mb-3 hidden text-sm text-muted-foreground sm:block">
            {t("assign.quickHint")}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {actions.map((action) => (
              <Button
                key={action.key}
                variant="outline"
                className="h-auto justify-between gap-3 py-2 text-left whitespace-normal"
                disabled={bulk.isPending}
                onClick={() => void apply(action)}
              >
                <span>
                  <span className="block font-medium">{t(`assign.actions.${action.key}`)}</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {t("assign.categoriesCount", { count: action.changes.length })}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">+{format(action.total)}</span>
              </Button>
            ))}
          </div>
        </section>
      )}

      {categories.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("assign.empty")}</p>
      ) : (
        <div className="grid gap-3 sm:gap-4">
          {sections.map((section) => (
            <section
              key={section.id}
              className="flat-mobile overflow-hidden rounded-xl border bg-card shadow-xs"
              aria-label={section.name}
            >
              <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.75rem] items-center gap-x-2 border-b bg-muted/65 px-3 py-1.5 sm:grid-cols-[minmax(0,1fr)_8rem_7.5rem] sm:gap-x-3 sm:px-4">
                <h2 className="truncate text-sm font-semibold">{section.name}</h2>
                <span className="text-right text-xs text-muted-foreground">
                  {t("categories.assigned")}
                </span>
                <span className="text-right text-xs text-muted-foreground">
                  {t("categories.available")}
                </span>
              </div>
              <ul className="divide-y">
                {section.categories.map((category) => {
                  const value = current?.categories[category.id];
                  const last = previous?.categories[category.id];
                  const carried = value ? value.available - value.assigned - value.activity : 0;
                  const hints = [
                    value?.goal
                      ? category.goalMonth
                        ? t("assign.goalBy", {
                            amount: format(value.goal),
                            target: format(category.goalTarget ?? 0),
                            month: formatMonthLabel(category.goalMonth),
                          })
                        : t("assign.goal", { amount: format(value.goal) })
                      : null,
                    carried !== 0 ? t("assign.carried", { amount: format(carried) }) : null,
                    last && (last.assigned !== 0 || last.activity !== 0)
                      ? t("assign.lastMonth", {
                          assigned: format(last.assigned),
                          spent: format(-last.activity),
                        })
                      : null,
                  ].filter(Boolean);
                  return (
                    <li
                      key={category.id}
                      className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.75rem] items-center gap-x-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_8rem_7.5rem] sm:gap-x-3 sm:px-4"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{category.name}</p>
                        {hints.length > 0 && (
                          <p className="text-xs text-muted-foreground">{hints.join(" · ")}</p>
                        )}
                      </div>
                      {value && canEdit ? (
                        <AssignedInput
                          category={category}
                          value={value}
                          currency={budget.currency}
                          save={save}
                          className="h-9"
                        />
                      ) : (
                        <Money
                          budgetId={budgetId}
                          value={value?.assigned ?? 0}
                          className="text-right"
                        />
                      )}
                      <div className="flex items-center justify-end">
                        {value && canEdit && value.available < 0 ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 rounded-full bg-destructive/10 px-2 text-xs font-semibold text-destructive hover:bg-destructive/20 sm:h-8 sm:px-2.5 sm:text-sm"
                            aria-label={`${t("assign.coverTitle")} · ${category.name}`}
                            onClick={() => setCoverFor(category)}
                          >
                            <Money budgetId={budgetId} value={value.available} />
                          </Button>
                        ) : value && canEdit && value.available > 0 && categories.length > 1 ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 rounded-full bg-emerald-50 px-2 text-xs font-semibold hover:bg-emerald-100 sm:h-8 sm:px-2.5 sm:text-sm dark:bg-emerald-950 dark:hover:bg-emerald-900"
                            aria-label={`${t("categories.move")} · ${category.name}`}
                            onClick={() => setMoveFrom(category)}
                          >
                            <Money budgetId={budgetId} value={value.available} />
                          </Button>
                        ) : (
                          <Money
                            budgetId={budgetId}
                            value={value?.available ?? 0}
                            className={cn(
                              "pr-2 text-xs font-semibold sm:text-sm",
                              (value?.available ?? 0) < 0 && "text-destructive",
                            )}
                          />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {coverFor && current && (
        <CoverOverspendingDialog
          budgetId={budgetId}
          target={coverFor}
          categories={categories}
          month={current}
          currency={budget.currency}
          save={save}
          onClose={() => setCoverFor(null)}
        />
      )}
      {fixingReady && current && (
        <ReadyToAssignDialog
          budgetId={budgetId}
          categories={categories}
          month={current}
          currency={budget.currency}
          save={save}
          onClose={() => setFixingReady(false)}
        />
      )}
      {moveFrom && current && (
        <MoveMoneyDialog
          budgetId={budgetId}
          source={moveFrom}
          categories={categories}
          month={current}
          currency={budget.currency}
          save={save}
          onClose={() => setMoveFrom(null)}
        />
      )}
    </>
  );
}
