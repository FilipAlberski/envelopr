import {
  addMonths,
  type BudgetMonthDto,
  budgetPermissions,
  type CategoryDto,
  type CategoryGroupDto,
  currentMonth,
  type UpdateAssignmentsInput,
} from "@envelopr/shared";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Archive,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  GripVertical,
  HandCoins,
  MoreHorizontal,
  Pencil,
  Plus,
  Target,
  Trash2,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { type DragEvent, type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AccountDialog } from "@/components/account-dialog";
import {
  AssignedInput,
  CoverOverspendingDialog,
  MoveMoneyDialog,
  ReadyToAssignDialog,
} from "@/components/budget-assignment";
import { BudgetSwitcher } from "@/components/budget-switcher";
import { ArchiveCategoryDialog } from "@/components/category-archive";
import { CategoryGoalDialog, GoalProgress } from "@/components/category-goal";
import { MobileBar } from "@/components/mobile-bar";
import { Money } from "@/components/money";
import { MonthSwitcher } from "@/components/month-switcher";
import { useQuickAdd } from "@/components/quick-add";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useHotkey } from "@/hooks/use-hotkey";
import { useIsDesktop, useMediaQuery } from "@/hooks/use-media-query";
import { ApiError, errorMessage } from "@/lib/api";
import {
  accountsQuery,
  activityQuery,
  budgetMonthQuery,
  budgetQuery,
  categoriesQuery,
  useCategoryMutations,
  useUpdateAssignments,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Small dialogs
// ---------------------------------------------------------------------------

function NameDialog({
  open,
  onOpenChange,
  title,
  label,
  placeholder,
  initial = "",
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  label: string;
  placeholder?: string;
  initial?: string;
  onSubmit: (name: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setPending(true);
    try {
      await onSubmit(name.trim());
      onOpenChange(false);
      setName(initial);
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setPending(false);
    }
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) setName(initial);
      }}
      title={title}
      className="sm:max-w-sm"
    >
      <form onSubmit={submit} className="grid gap-4 pb-2">
        <div className="grid gap-1.5">
          <Label htmlFor="name-dialog-input">{label}</Label>
          <Input
            id="name-dialog-input"
            autoFocus
            value={name}
            maxLength={100}
            placeholder={placeholder}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={pending || !name.trim()}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}

function DeleteCategoryDialog({
  budgetId,
  category,
  groups,
  onClose,
}: {
  budgetId: string;
  category: CategoryDto | null;
  groups: CategoryGroupDto[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { deleteCategory } = useCategoryMutations(budgetId);
  const [target, setTarget] = useState("none");
  const others = groups
    .filter((g) => !g.isSystem)
    .flatMap((g) => g.categories.map((c) => ({ ...c, groupName: g.name })))
    .filter((c) => c.id !== category?.id && !c.paymentAccountId);

  async function confirm() {
    if (!category) return;
    try {
      await deleteCategory.mutateAsync({
        id: category.id,
        reassignTo: target === "none" ? null : target,
      });
      toast.success(t("categories.deleted"));
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <ResponsiveModal
      open={category !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t("categories.deleteCategoryTitle", { name: category?.name })}
      className="sm:max-w-md"
    >
      <div className="grid gap-4 pb-2">
        <p className="text-sm text-muted-foreground">{t("categories.deleteCategoryHint")}</p>
        <div className="grid gap-1.5">
          <Label htmlFor="reassign">{t("categories.reassignTo")}</Label>
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger id="reassign" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("categories.noReassign")}</SelectItem>
              {others.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.groupName} › {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={deleteCategory.isPending}>
            {t("categories.deleteCategory")}
          </Button>
        </div>
      </div>
    </ResponsiveModal>
  );
}

// ---------------------------------------------------------------------------
// Getting started
// ---------------------------------------------------------------------------

/** Phone layout: name and Available; tapping opens the amounts and actions (like YNAB). */
function MobileCategoryRow({
  budgetId,
  category,
  value,
  spent,
  activityLabel,
  canEdit,
  canMove,
  currency,
  save,
  onMove,
  onCover,
  menu,
}: {
  budgetId: string;
  category: CategoryDto;
  value: BudgetMonthDto["categories"][string] | undefined;
  spent: number;
  activityLabel: string;
  canEdit: boolean;
  canMove: boolean;
  currency: string;
  save: (changes: UpdateAssignmentsInput) => Promise<unknown>;
  onMove: () => void;
  onCover: () => void;
  menu: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const available = value?.available ?? 0;
  const panelId = `category-${category.id}`;
  return (
    <li className={cn(category.hidden && "opacity-60", open && "bg-muted/30")}>
      <button
        type="button"
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{category.name}</span>
          {value?.goal != null && value.goal > 0 && (
            <progress
              className="mt-1 block h-1 w-full accent-primary"
              max={value.goal}
              value={Math.min(value.goal, Math.max(0, value.assigned))}
              aria-hidden="true"
            />
          )}
        </span>
        <span
          className={cn(
            "flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-semibold",
            available > 0 &&
              "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
            available === 0 && "bg-muted text-muted-foreground",
            available < 0 && "bg-destructive/10 text-destructive",
          )}
        >
          {available < 0 && <TriangleAlert className="size-3.5" aria-hidden="true" />}
          <Money budgetId={budgetId} value={available} colored={false} />
        </span>
      </button>
      {open && value && (
        <div id={panelId} className="grid gap-2 px-3 pb-3">
          <div className="grid grid-cols-2 items-center gap-x-3 gap-y-1.5 text-sm">
            <span className="text-muted-foreground">{t("categories.assigned")}</span>
            {canEdit ? (
              <AssignedInput
                category={category}
                value={value}
                currency={currency}
                save={save}
                className="h-9"
              />
            ) : (
              <Money budgetId={budgetId} value={value.assigned} className="text-right" />
            )}
            <span className="text-muted-foreground">{activityLabel}</span>
            <Money budgetId={budgetId} value={spent} className="pr-1.5 text-right" />
          </div>
          {value.goal !== null && (
            <GoalProgress
              budgetId={budgetId}
              goal={value.goal}
              assigned={value.assigned}
              category={category}
            />
          )}
          {canEdit && (
            <div className="flex items-center justify-end gap-2">
              {available < 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${t("assign.coverTitle")} · ${category.name}`}
                  onClick={onCover}
                >
                  {t("assign.cover")}
                </Button>
              )}
              {available > 0 && canMove && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${t("categories.move")} · ${category.name}`}
                  onClick={onMove}
                >
                  {t("categories.move")}
                </Button>
              )}
              {menu}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** Phones: a slim, tappable Ready to Assign strip (opens "Budżetuj"), like YNAB's banner. */
function ReadyToAssignStrip({
  budgetId,
  month,
  value,
  onFix,
}: {
  budgetId: string;
  month: string;
  value: BudgetMonthDto;
  /** Opens the quick fix / assign dialog; absent for viewers. */
  onFix?: () => void;
}) {
  const { t } = useTranslation();
  const amount = value.readyToAssign;
  return (
    <div
      className={cn(
        "-mx-3 -mt-3 mb-3 flex items-center gap-2 px-4 py-2.5 md:hidden",
        amount > 0 && "bg-emerald-600 text-white",
        amount === 0 && "border-b bg-card text-muted-foreground",
        amount < 0 && "bg-destructive text-white",
      )}
    >
      <Link
        to="/budgets/$budgetId/assign"
        params={{ budgetId }}
        search={{ month }}
        className="flex min-w-0 flex-1 items-center gap-2"
      >
        <span className="min-w-0 flex-1">
          <Money
            budgetId={budgetId}
            value={amount}
            colored={false}
            className="block text-lg leading-tight font-semibold"
          />
          <span className="block text-xs opacity-90">
            {amount < 0 ? t("assign.overAssigned") : t("ledger.readyToAssign")}
            {value.assignedInFuture !== 0 && (
              <>
                {" · "}
                {t("ledger.assignedInFuture")}{" "}
                <Money budgetId={budgetId} value={value.assignedInFuture} colored={false} />
              </>
            )}
          </span>
        </span>
        <span
          className={cn(
            "flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-sm font-semibold",
            amount === 0 ? "bg-muted text-foreground" : "bg-white/20",
          )}
        >
          {amount === 0 ? t("assign.allAssignedShort") : t("assign.open")}
          <ChevronRight className="size-4" aria-hidden="true" />
        </span>
      </Link>
      {onFix && amount !== 0 && (
        <button
          type="button"
          onClick={onFix}
          className="shrink-0 rounded-full bg-white px-3 py-1 text-sm font-semibold text-zinc-900 shadow-xs"
        >
          {amount < 0 ? t("assign.fix") : t("assign.give")}
        </button>
      )}
    </div>
  );
}

function GetStarted({
  budgetId,
  hasAccounts,
  hasCategories,
  onAddGroup,
}: {
  budgetId: string;
  hasAccounts: boolean;
  hasCategories: boolean;
  onAddGroup: () => void;
}) {
  const { t } = useTranslation();
  const quickAdd = useQuickAdd();
  const [addingAccount, setAddingAccount] = useState(false);
  const steps: { done: boolean; label: string; action?: ReactNode }[] = [
    {
      done: hasAccounts,
      label: t("getStarted.step1"),
      action: (
        <Button size="sm" onClick={() => setAddingAccount(true)}>
          {t("accounts.add")}
        </Button>
      ),
    },
    {
      done: hasCategories,
      label: t("getStarted.step2"),
      action: (
        <Button size="sm" variant={hasAccounts ? "default" : "outline"} onClick={onAddGroup}>
          {t("categories.addGroup")}
        </Button>
      ),
    },
    {
      done: false,
      label: t("getStarted.step3"),
      action: hasAccounts ? (
        <Button size="sm" variant="outline" onClick={() => quickAdd.open()}>
          {t("transactions.add")}
        </Button>
      ) : undefined,
    },
  ];
  return (
    <section className="mb-6 rounded-xl border bg-card p-4">
      <h2 className="mb-3 font-semibold">{t("getStarted.title")}</h2>
      <ol className="grid gap-3">
        {steps.map((step, i) => (
          <li key={step.label} className="flex flex-wrap items-center gap-3">
            <span
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-medium",
                step.done && "border-primary bg-primary text-primary-foreground",
              )}
            >
              {step.done ? <Check className="size-4" /> : i + 1}
            </span>
            <span className={cn("flex-1", step.done && "text-muted-foreground line-through")}>
              {step.label}
            </span>
            {!step.done && step.action}
          </li>
        ))}
      </ol>
      <AccountDialog budgetId={budgetId} open={addingAccount} onOpenChange={setAddingAccount} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

type Dialog =
  | { kind: "addGroup" }
  | { kind: "renameGroup"; group: CategoryGroupDto }
  | { kind: "addCategory"; group: CategoryGroupDto }
  | { kind: "renameCategory"; category: CategoryDto };

export function BudgetOverviewPage({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { data: allGroups } = useSuspenseQuery(categoriesQuery(budgetId));
  // Finished events live in the archive (budget settings), not in the budget.
  const groups = allGroups.map((group) => ({
    ...group,
    categories: group.categories.filter((category) => !category.archivedAt),
  }));
  const { data: accounts } = useSuspenseQuery(accountsQuery(budgetId));
  const [{ month, direction }, setPeriod] = useState({
    month: currentMonth(),
    direction: "initial",
  });
  const activity = useQuery(activityQuery(budgetId, month)).data;
  const monthQuery = useQuery(budgetMonthQuery(budgetId, month));
  const monthly = monthQuery.data;
  const updateAssignments = useUpdateAssignments(budgetId, month);
  const [moveFrom, setMoveFrom] = useState<CategoryDto | null>(null);
  const [coverFor, setCoverFor] = useState<CategoryDto | null>(null);
  const [fixingReady, setFixingReady] = useState(false);
  const mutations = useCategoryMutations(budgetId);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [deleting, setDeleting] = useState<CategoryDto | null>(null);
  const [goal, setGoal] = useState<CategoryDto | null>(null);
  const [archiving, setArchiving] = useState<CategoryDto | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const { canEdit } = budgetPermissions(budget.role);
  const isWide = useMediaQuery("(min-width: 640px)");
  const isDesktop = useIsDesktop();

  function changeMonth(delta: number) {
    setPeriod((previous) => ({
      month: addMonths(previous.month, delta),
      direction: delta < 0 ? "previous" : "next",
    }));
    setMoveFrom(null);
    setCoverFor(null);
    setFixingReady(false);
  }
  useHotkey(
    "ArrowLeft",
    () => changeMonth(-1),
    !moveFrom && !coverFor && !fixingReady && !dialog && !deleting && !goal && !archiving,
  );
  useHotkey(
    "ArrowRight",
    () => changeMonth(1),
    !moveFrom && !coverFor && !fixingReady && !dialog && !deleting && !goal && !archiving,
  );

  async function saveAssignments(changes: UpdateAssignmentsInput) {
    try {
      await updateAssignments.mutateAsync(changes);
      return true;
    } catch (err) {
      toast.error(
        err instanceof ApiError && err.code === "assignment_conflict"
          ? t("categories.assignmentConflict")
          : errorMessage(err, t("common.error")),
      );
      return false;
    }
  }

  const userGroups = groups.filter((g) => !g.isSystem);
  const hiddenCount =
    userGroups.filter((g) => g.hidden).length +
    userGroups.flatMap((g) => g.categories).filter((c) => c.hidden).length;
  const visibleGroups = userGroups.filter((g) => showHidden || !g.hidden);
  const paymentCategories = groups.flatMap((group) =>
    group.categories.filter((category) => category.paymentAccountId),
  );
  const overviewGroups: CategoryGroupDto[] =
    paymentCategories.length > 0
      ? [
          {
            id: "credit-card-payments",
            name: t("categories.cardPayments"),
            categories: paymentCategories,
            hidden: false,
            sortOrder: 0,
            isSystem: true,
          },
          ...visibleGroups,
        ]
      : visibleGroups;
  const hasCategories = userGroups.some((g) => g.categories.length > 0);
  const spent = (id: string) => monthly?.categories[id]?.activity ?? 0;
  const moveCategories = overviewGroups.flatMap((group) =>
    group.categories.filter((category) => showHidden || !category.hidden),
  );

  const run = (promise: Promise<unknown>, message?: string) =>
    promise
      .then(() => message && toast.success(message))
      .catch((err) => toast.error(errorMessage(err, t("common.error"))));

  function reorder(categoryId: string, groupId: string, beforeId: string | null) {
    if (categoryId === beforeId || mutations.reorderCategory.isPending) return;
    void run(mutations.reorderCategory.mutateAsync({ categoryId, groupId, beforeId }));
  }

  function dragOver(event: DragEvent) {
    if (!dragging || mutations.reorderCategory.isPending) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }

  function drop(event: DragEvent, groupId: string, beforeId: string | null) {
    if (!dragging) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(null);
    reorder(dragging, groupId, beforeId);
  }

  const totals =
    monthly &&
    Object.values(monthly.categories).reduce(
      (sum, category) => ({
        assigned: sum.assigned + category.assigned,
        overspent: sum.overspent + Math.max(0, -category.available),
      }),
      { assigned: 0, overspent: 0 },
    );

  return (
    <>
      <MobileBar
        title={<BudgetSwitcher currentBudgetId={budgetId} className="h-8 max-w-[45vw] px-1.5" />}
        actions={<MonthSwitcher month={month} onChange={changeMonth} compact />}
      />
      <header className="mb-5 hidden items-center justify-between gap-3 md:flex">
        <h1 className="min-w-0 truncate font-serif text-3xl leading-tight tracking-tight">
          {budget.name}
        </h1>
        <div className="rounded-2xl border bg-card p-0.5 shadow-xs">
          <MonthSwitcher month={month} onChange={changeMonth} />
        </div>
      </header>

      {monthly && !isDesktop && (
        <ReadyToAssignStrip
          budgetId={budgetId}
          month={month}
          value={monthly}
          onFix={canEdit ? () => setFixingReady(true) : undefined}
        />
      )}

      <section
        key={month}
        data-direction={direction}
        className="budget-summary relative isolate mb-6 hidden overflow-hidden rounded-2xl px-6 py-5 text-white shadow-sm md:block"
      >
        <div className="relative grid items-end gap-3 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] sm:gap-6">
          <div className="min-w-0">
            <h2 className="mb-1 flex items-center gap-2 text-xs font-semibold text-emerald-100 sm:mb-2 sm:text-sm">
              <Wallet className="size-4" aria-hidden="true" />
              {t("ledger.readyToAssign")}
            </h2>
            {monthly ? (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:justify-start sm:gap-x-4">
                <Link
                  to="/budgets/$budgetId/assign"
                  params={{ budgetId }}
                  search={{ month }}
                  className="block min-w-0 max-w-full rounded-lg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-white"
                >
                  <Money
                    budgetId={budgetId}
                    key={monthly.readyToAssign}
                    value={monthly.readyToAssign}
                    colored={false}
                    className={cn(
                      "budget-balance-change block max-w-full overflow-x-auto text-3xl leading-tight font-semibold tracking-tight sm:text-4xl",
                      monthly.readyToAssign < 0 && "text-orange-200",
                    )}
                  />
                </Link>
                <Link
                  to="/budgets/$budgetId/assign"
                  params={{ budgetId }}
                  search={{ month }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-sm font-semibold text-white transition-colors hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-white"
                >
                  <HandCoins className="size-4" aria-hidden="true" />
                  {t("assign.open")}
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Link>
                {canEdit && monthly.readyToAssign !== 0 && (
                  <button
                    type="button"
                    onClick={() => setFixingReady(true)}
                    className="inline-flex shrink-0 items-center rounded-full bg-white px-3 py-1 text-sm font-semibold text-zinc-900 transition-colors hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-white"
                  >
                    {monthly.readyToAssign < 0 ? t("assign.fix") : t("assign.give")}
                  </button>
                )}
              </div>
            ) : monthQuery.isError ? (
              <Button
                variant="outline"
                size="sm"
                className="bg-transparent text-white"
                onClick={() => void monthQuery.refetch()}
              >
                {t("common.retry")}
              </Button>
            ) : (
              <span role="status" className="text-sm text-emerald-100">
                {t("categories.loadingBudget")}
              </span>
            )}
            {monthly && monthly.assignedInFuture !== 0 && (
              <p className="mt-2 text-sm text-emerald-100">
                {t("ledger.assignedInFuture")}{" "}
                <Money budgetId={budgetId} value={monthly.assignedInFuture} colored={false} />
              </p>
            )}
          </div>
          {totals && (
            <dl className="grid min-w-0 grid-cols-2 gap-3 border-t border-white/20 pt-2.5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
              <div className="min-w-0">
                <dt className="text-xs text-emerald-100 sm:text-sm">{t("categories.assigned")}</dt>
                <dd className="overflow-x-auto text-base font-semibold sm:text-lg">
                  <Money budgetId={budgetId} value={totals.assigned} colored={false} />
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-emerald-100 sm:text-sm">{t("ledger.overBudget")}</dt>
                <dd
                  className={cn(
                    "flex items-baseline gap-1 overflow-x-auto text-base font-semibold sm:text-lg",
                    totals.overspent > 0 && "text-orange-200",
                  )}
                >
                  {totals.overspent > 0 && (
                    <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <Money budgetId={budgetId} value={totals.overspent} colored={false} />
                </dd>
              </div>
            </dl>
          )}
        </div>
      </section>

      {canEdit && (accounts.length === 0 || !hasCategories) && (
        <GetStarted
          budgetId={budgetId}
          hasAccounts={accounts.length > 0}
          hasCategories={hasCategories}
          onAddGroup={() => setDialog({ kind: "addGroup" })}
        />
      )}

      {activity && activity.uncategorizedCount > 0 && (
        <Link
          to="/budgets/$budgetId/transactions"
          params={{ budgetId }}
          className="mb-4 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {t("categories.uncategorized", { count: activity.uncategorizedCount })}
        </Link>
      )}

      <div className="budget-categories grid gap-3 sm:gap-4">
        {overviewGroups.map((group) => {
          const categories = group.categories.filter((c) => showHidden || !c.hidden);
          const activityLabel = t(
            group.isSystem ? "categories.paymentActivity" : "categories.activity",
          );
          const total = group.categories.reduce((s, c) => s + spent(c.id), 0);
          return (
            <section
              key={group.id}
              className={cn(
                "budget-group flat-mobile overflow-hidden rounded-xl border bg-card shadow-xs",
                group.hidden && "opacity-60",
              )}
            >
              {/* biome-ignore lint/a11y/noStaticElementInteractions: the drop target has an equivalent keyboard command in each category menu */}
              <header
                className="flex items-center gap-2 border-b bg-muted/65 px-3 py-1.5 sm:px-4 sm:py-2"
                onDragOver={!group.isSystem && canEdit ? dragOver : undefined}
                onDrop={
                  !group.isSystem && canEdit ? (event) => drop(event, group.id, null) : undefined
                }
              >
                <h2
                  className={cn(
                    "min-w-0 flex-1 text-sm font-semibold",
                    group.isSystem ? "break-words" : "truncate",
                  )}
                >
                  {group.name}
                </h2>
                <span className="hidden text-xs text-muted-foreground sm:inline">
                  {activityLabel}
                </span>
                <Money
                  budgetId={budgetId}
                  value={total}
                  className="hidden text-right text-sm font-medium sm:block sm:min-w-24"
                />
                <Money
                  budgetId={budgetId}
                  value={group.categories.reduce(
                    (sum, c) => sum + (monthly?.categories[c.id]?.available ?? 0),
                    0,
                  )}
                  colored={false}
                  className="text-xs font-medium text-muted-foreground sm:hidden"
                />
                {canEdit && !group.isSystem && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={group.name}
                      >
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setDialog({ kind: "addCategory", group })}>
                        <Plus /> {t("categories.addCategory")}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDialog({ kind: "renameGroup", group })}>
                        <Pencil /> {t("categories.rename")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          run(
                            mutations.updateGroup.mutateAsync({
                              id: group.id,
                              hidden: !group.hidden,
                            }),
                          )
                        }
                      >
                        {group.hidden ? <Eye /> : <EyeOff />}
                        {group.hidden ? t("categories.show") : t("categories.hide")}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() =>
                          run(mutations.deleteGroup.mutateAsync(group.id), t("categories.deleted"))
                        }
                      >
                        <Trash2 /> {t("categories.deleteGroup")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </header>
              <div className="hidden grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_1.75rem] items-center gap-1 px-2 py-2 text-right text-xs sm:grid text-muted-foreground sm:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,6.5rem))_1.75rem] sm:gap-2 sm:px-4">
                <span />
                <span>{t("categories.assigned")}</span>
                <span>{activityLabel}</span>
                <span>{t("categories.available")}</span>
              </div>
              <ul className="budget-rows divide-y">
                {categories.map((category, index) => {
                  const categoryMonth = monthly?.categories[category.id];
                  const menu =
                    canEdit && !group.isSystem ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            aria-label={category.name}
                          >
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() => setDialog({ kind: "renameCategory", category })}
                          >
                            <Pencil /> {t("categories.rename")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              run(
                                mutations.updateCategory.mutateAsync({
                                  id: category.id,
                                  hidden: !category.hidden,
                                }),
                              )
                            }
                          >
                            {category.hidden ? <Eye /> : <EyeOff />}
                            {category.hidden ? t("categories.show") : t("categories.hide")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setGoal(category)}>
                            <Target /> {t("goals.title")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={index === 0}
                            onSelect={() =>
                              reorder(category.id, group.id, categories[index - 1]?.id ?? null)
                            }
                          >
                            {t("goals.moveUp")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={index === categories.length - 1}
                            onSelect={() =>
                              reorder(category.id, group.id, categories[index + 2]?.id ?? null)
                            }
                          >
                            {t("goals.moveDown")}
                          </DropdownMenuItem>
                          {userGroups.length > 1 && (
                            <DropdownMenuSub>
                              <DropdownMenuSubTrigger>
                                {t("goals.moveToGroup")}
                              </DropdownMenuSubTrigger>
                              <DropdownMenuSubContent>
                                {userGroups
                                  .filter((other) => other.id !== group.id)
                                  .map((other) => (
                                    <DropdownMenuItem
                                      key={other.id}
                                      onSelect={() => reorder(category.id, other.id, null)}
                                    >
                                      {other.name}
                                    </DropdownMenuItem>
                                  ))}
                              </DropdownMenuSubContent>
                            </DropdownMenuSub>
                          )}
                          <DropdownMenuItem onSelect={() => setArchiving(category)}>
                            <Archive /> {t("archive.action")}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setDeleting(category)}
                          >
                            <Trash2 /> {t("categories.deleteCategory")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null;
                  if (!isWide) {
                    return (
                      <MobileCategoryRow
                        key={`${month}:${category.id}`}
                        budgetId={budgetId}
                        category={category}
                        value={categoryMonth}
                        spent={spent(category.id)}
                        activityLabel={activityLabel}
                        canEdit={canEdit}
                        canMove={moveCategories.length > 1}
                        currency={budget.currency}
                        save={saveAssignments}
                        onMove={() => setMoveFrom(category)}
                        onCover={() => setCoverFor(category)}
                        menu={menu}
                      />
                    );
                  }
                  return (
                    <li
                      key={`${month}:${category.id}`}
                      onDragOver={!group.isSystem && canEdit ? dragOver : undefined}
                      onDrop={
                        !group.isSystem && canEdit
                          ? (event) => drop(event, group.id, category.id)
                          : undefined
                      }
                      className={cn(
                        "grid grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_1.75rem] items-center gap-1 px-2 py-2.5 text-xs transition-colors hover:bg-muted/30 sm:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,6.5rem))_1.75rem] sm:gap-2 sm:px-4 sm:text-sm",
                        (category.hidden || dragging === category.id) && "opacity-60",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1">
                        {canEdit && !group.isSystem && (
                          <span
                            aria-hidden="true"
                            draggable
                            onDragStart={(event) => {
                              setDragging(category.id);
                              event.dataTransfer.setData("text/plain", category.id);
                              event.dataTransfer.effectAllowed = "move";
                            }}
                            onDragEnd={() => setDragging(null)}
                            className="hidden cursor-grab p-0.5 md:block"
                            data-category-drag={category.id}
                          >
                            <GripVertical className="size-3.5 text-muted-foreground" />
                          </span>
                        )}
                        <span className="truncate font-medium" title={category.name}>
                          {category.name}
                        </span>
                        {category.hidden && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            ({t("categories.hiddenBadge")})
                          </span>
                        )}
                      </span>
                      {categoryMonth ? (
                        canEdit ? (
                          <AssignedInput
                            category={category}
                            value={categoryMonth}
                            currency={budget.currency}
                            save={saveAssignments}
                          />
                        ) : (
                          <Money
                            budgetId={budgetId}
                            value={categoryMonth.assigned}
                            className="text-right"
                          />
                        )
                      ) : (
                        <span />
                      )}
                      <Money
                        budgetId={budgetId}
                        value={spent(category.id)}
                        className="text-right"
                      />
                      {categoryMonth ? (
                        canEdit && categoryMonth.available < 0 ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="justify-self-end rounded-full bg-destructive/10 px-1.5 font-semibold text-xs text-destructive hover:bg-destructive/20 sm:px-2.5 sm:text-sm"
                            aria-label={`${t("assign.coverTitle")} · ${category.name}`}
                            onClick={() => setCoverFor(category)}
                          >
                            <Money budgetId={budgetId} value={categoryMonth.available} />
                          </Button>
                        ) : canEdit && categoryMonth.available > 0 && moveCategories.length > 1 ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="budget-available justify-self-end rounded-full bg-emerald-50 px-1.5 font-semibold text-xs hover:bg-emerald-100 sm:px-2.5 sm:text-sm dark:bg-emerald-950 dark:hover:bg-emerald-900"
                            aria-label={`${t("categories.move")} · ${category.name}`}
                            onClick={() => setMoveFrom(category)}
                          >
                            <Money budgetId={budgetId} value={categoryMonth.available} />
                          </Button>
                        ) : (
                          <Money
                            budgetId={budgetId}
                            value={categoryMonth.available}
                            className={cn(
                              "text-right",
                              categoryMonth.available < 0 && "text-destructive",
                            )}
                          />
                        )
                      ) : (
                        <span />
                      )}
                      {menu}
                      {categoryMonth && categoryMonth.goal !== null && (
                        <GoalProgress
                          budgetId={budgetId}
                          goal={categoryMonth.goal}
                          assigned={categoryMonth.assigned}
                          category={category}
                        />
                      )}
                    </li>
                  );
                })}
                {canEdit && !group.isSystem && (
                  <li>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-muted-foreground hover:bg-muted/50"
                      onClick={() => setDialog({ kind: "addCategory", group })}
                    >
                      <Plus className="size-4" /> {t("categories.addCategory")}
                    </button>
                  </li>
                )}
              </ul>
            </section>
          );
        })}

        <div className="flex flex-wrap gap-2">
          {canEdit && userGroups.length > 0 && (
            <Button variant="outline" onClick={() => setDialog({ kind: "addGroup" })}>
              <Plus /> {t("categories.addGroup")}
            </Button>
          )}
          {hiddenCount > 0 && (
            <Button variant="ghost" onClick={() => setShowHidden((v) => !v)}>
              {showHidden
                ? t("categories.hideHidden")
                : t("categories.showHidden", { count: hiddenCount })}
            </Button>
          )}
        </div>
      </div>

      {coverFor && monthly && (
        <CoverOverspendingDialog
          budgetId={budgetId}
          target={coverFor}
          categories={moveCategories}
          month={monthly}
          currency={budget.currency}
          save={saveAssignments}
          onClose={() => setCoverFor(null)}
        />
      )}
      {fixingReady && monthly && (
        <ReadyToAssignDialog
          budgetId={budgetId}
          categories={moveCategories}
          month={monthly}
          currency={budget.currency}
          save={saveAssignments}
          onClose={() => setFixingReady(false)}
        />
      )}
      {moveFrom && monthly && (
        <MoveMoneyDialog
          budgetId={budgetId}
          source={moveFrom}
          categories={moveCategories}
          month={monthly}
          currency={budget.currency}
          save={saveAssignments}
          onClose={() => setMoveFrom(null)}
        />
      )}

      {goal && (
        <CategoryGoalDialog
          key={goal.id}
          category={goal}
          currency={budget.currency}
          onClose={() => setGoal(null)}
          onApply={async (change) => {
            try {
              await mutations.updateCategory.mutateAsync({ id: goal.id, ...change });
              setGoal(null);
            } catch (err) {
              toast.error(errorMessage(err, t("common.error")));
            }
          }}
        />
      )}

      <NameDialog
        open={dialog?.kind === "addGroup"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("categories.addGroup")}
        label={t("categories.groupName")}
        placeholder={t("categories.groupPlaceholder")}
        onSubmit={(name) => mutations.createGroup.mutateAsync(name)}
      />
      <NameDialog
        key={dialog?.kind === "renameGroup" ? dialog.group.id : "rename-group"}
        open={dialog?.kind === "renameGroup"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("categories.rename")}
        label={t("categories.groupName")}
        initial={dialog?.kind === "renameGroup" ? dialog.group.name : ""}
        onSubmit={(name) =>
          dialog?.kind === "renameGroup"
            ? mutations.updateGroup.mutateAsync({ id: dialog.group.id, name })
            : Promise.resolve()
        }
      />
      <NameDialog
        key={dialog?.kind === "addCategory" ? `add-${dialog.group.id}` : "add-category"}
        open={dialog?.kind === "addCategory"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={
          dialog?.kind === "addCategory"
            ? `${t("categories.addCategory")} · ${dialog.group.name}`
            : t("categories.addCategory")
        }
        label={t("categories.categoryName")}
        placeholder={t("categories.categoryPlaceholder")}
        onSubmit={(name) =>
          dialog?.kind === "addCategory"
            ? mutations.createCategory.mutateAsync({ groupId: dialog.group.id, name })
            : Promise.resolve()
        }
      />
      <NameDialog
        key={dialog?.kind === "renameCategory" ? dialog.category.id : "rename-category"}
        open={dialog?.kind === "renameCategory"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("categories.rename")}
        label={t("categories.categoryName")}
        initial={dialog?.kind === "renameCategory" ? dialog.category.name : ""}
        onSubmit={(name) =>
          dialog?.kind === "renameCategory"
            ? mutations.updateCategory.mutateAsync({ id: dialog.category.id, name })
            : Promise.resolve()
        }
      />
      {archiving && (
        <ArchiveCategoryDialog
          key={archiving.id}
          budgetId={budgetId}
          category={archiving}
          groups={groups}
          month={month}
          available={monthly?.categories[archiving.id]?.available ?? 0}
          onClose={() => setArchiving(null)}
        />
      )}
      <DeleteCategoryDialog
        key={deleting?.id ?? "none"}
        budgetId={budgetId}
        category={deleting}
        groups={groups}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
