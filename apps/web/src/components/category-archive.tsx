import {
  type ArchivedCategoryDto,
  addMonths,
  type CategoryDto,
  type CategoryGroupDto,
  currentMonth,
  isMonth,
  monthOf,
} from "@envelopr/shared";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Repeat2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Money } from "@/components/money";
import { formatAmountInput, MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { currentLocale } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { formatDate, formatMonthLabel } from "@/lib/ledger";
import {
  archivedCategoriesQuery,
  budgetQuery,
  categoriesQuery,
  useCategoryMutations,
} from "@/lib/queries";

const READY_TO_ASSIGN = "ready-to-assign";

/**
 * Finishing an event (e.g. Christmas 2026): what is left goes back to Ready to Assign or
 * to another category, and the category leaves the budget but stays in reports.
 */
export function ArchiveCategoryDialog({
  budgetId,
  category,
  groups,
  month,
  available,
  onClose,
}: {
  budgetId: string;
  category: CategoryDto;
  groups: CategoryGroupDto[];
  month: string;
  available: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { archiveCategory } = useCategoryMutations(budgetId);
  const [target, setTarget] = useState(READY_TO_ASSIGN);
  const others = groups
    .filter((g) => !g.isSystem)
    .flatMap((g) => g.categories.map((c) => ({ ...c, groupName: g.name })))
    .filter((c) => c.id !== category.id && !c.paymentAccountId && !c.hidden);

  async function confirm() {
    try {
      await archiveCategory.mutateAsync({
        id: category.id,
        month,
        moveTo: target === READY_TO_ASSIGN ? null : target,
      });
      toast.success(t("archive.done", { name: category.name }));
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("archive.title", { name: category.name })}
      className="sm:max-w-md"
    >
      <div className="grid gap-4 pb-2">
        <p className="text-sm text-muted-foreground">{t("archive.hint")}</p>
        {available < 0 ? (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {t("archive.overspent")}
          </p>
        ) : (
          available > 0 && (
            <div className="grid gap-1.5">
              <Label htmlFor="archive-target">
                {t("archive.leftover")} <Money budgetId={budgetId} value={available} />
              </Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger id="archive-target" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={READY_TO_ASSIGN}>{t("archive.toReady")}</SelectItem>
                  {others.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.groupName} › {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={confirm} disabled={available < 0 || archiveCategory.isPending}>
            <Archive /> {t("archive.confirm")}
          </Button>
        </div>
      </div>
    </ResponsiveModal>
  );
}

/** "Wigilia 2026" → "Wigilia 2027"; other names get no year guessed. */
function nextName(name: string) {
  return name.replace(/\b(20\d{2})\b/, (year) => String(Number(year) + 1));
}

function RepeatDialog({
  budgetId,
  item,
  category,
  onClose,
}: {
  budgetId: string;
  item: ArchivedCategoryDto;
  category: CategoryDto | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { createCategory, updateCategory } = useCategoryMutations(budgetId);
  const locale = currentLocale();
  const lastMonth = category?.goalMonth ?? (item.lastDate ? monthOf(item.lastDate) : null);
  const suggestedMonth = lastMonth ? addMonths(lastMonth, 12) : addMonths(currentMonth(), 12);
  const [name, setName] = useState(nextName(item.name));
  const [amount, setAmount] = useState(
    item.spent > 0 ? formatAmountInput(item.spent, budget.currency, locale) : "",
  );
  const [month, setMonth] = useState<string>(
    suggestedMonth >= currentMonth() ? suggestedMonth : addMonths(currentMonth(), 1),
  );
  const [busy, setBusy] = useState(false);
  const value = parseAmountInput(amount, budget.currency);
  const withGoal = value !== null && Number.isSafeInteger(value) && value > 0;
  const valid =
    name.trim().length > 0 &&
    (amount.trim() === "" || (withGoal && isMonth(month) && month >= currentMonth()));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy || !category) return;
    setBusy(true);
    try {
      const groups = await createCategory.mutateAsync({
        groupId: category.groupId,
        name: name.trim(),
      });
      const created = groups
        .find((g) => g.id === category.groupId)
        ?.categories.filter((c) => c.name === name.trim() && !c.archivedAt)
        .at(-1);
      if (created && withGoal && value !== null) {
        await updateCategory.mutateAsync({ id: created.id, goalTarget: value, goalMonth: month });
      }
      toast.success(t("archive.repeated", { name: name.trim() }));
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("archive.repeatTitle", { name: item.name })}
      className="sm:max-w-md"
    >
      <form className="grid gap-4 pb-2" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">{t("archive.repeatHint")}</p>
        <div className="grid gap-1.5">
          <Label htmlFor="repeat-name">{t("categories.categoryName")}</Label>
          <Input
            id="repeat-name"
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="repeat-amount">{t("goals.targetAmount")}</Label>
          <MoneyInput
            id="repeat-amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="repeat-month">{t("goals.targetMonth")}</Label>
          <Input
            id="repeat-month"
            type="month"
            min={currentMonth()}
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!valid || busy || !category}>
            <Repeat2 /> {t("archive.repeat")}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}

/** Finished events with what was planned and spent; restore or repeat them next year. */
export function CategoryArchive({
  budgetId,
  canEdit,
  hideTitle,
}: {
  budgetId: string;
  canEdit: boolean;
  hideTitle?: boolean;
}) {
  const { t } = useTranslation();
  const { data: archived } = useQuery(archivedCategoriesQuery(budgetId));
  const { data: groups } = useQuery(categoriesQuery(budgetId));
  const { unarchiveCategory } = useCategoryMutations(budgetId);
  const [repeating, setRepeating] = useState<ArchivedCategoryDto | null>(null);
  const byId = new Map(groups?.flatMap((g) => g.categories).map((c) => [c.id, c]));

  async function restore(item: ArchivedCategoryDto) {
    try {
      await unarchiveCategory.mutateAsync(item.id);
      toast.success(t("archive.restored", { name: item.name }));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className={hideTitle ? "hidden md:block" : undefined}>
          {t("more.items.archive")}
        </CardTitle>
        <CardDescription>{t("archive.sectionHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        {archived && archived.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("archive.empty")}</p>
        )}
        <ul className="divide-y">
          {archived?.map((item) => {
            const category = byId.get(item.id);
            return (
              <li key={item.id} className="grid gap-2 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{item.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {item.groupName}
                      {category?.goalMonth && ` · ${formatMonthLabel(category.goalMonth)}`}
                      {item.firstDate &&
                        item.lastDate &&
                        ` · ${formatDate(item.firstDate)} – ${formatDate(item.lastDate)}`}
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    <Money budgetId={budgetId} value={-item.spent} />
                    <div className="text-xs text-muted-foreground">
                      {t("archive.transactions", { count: item.transactionCount })}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {t("archive.planned")} <Money budgetId={budgetId} value={item.assigned} />
                  </span>
                  {canEdit && (
                    <span className="flex gap-2">
                      <Button size="sm" variant="ghost" onClick={() => void restore(item)}>
                        <ArchiveRestore /> {t("archive.restore")}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setRepeating(item)}>
                        <Repeat2 /> {t("archive.repeat")}
                      </Button>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
      {repeating && (
        <RepeatDialog
          key={repeating.id}
          budgetId={budgetId}
          item={repeating}
          category={byId.get(repeating.id)}
          onClose={() => setRepeating(null)}
        />
      )}
    </Card>
  );
}
