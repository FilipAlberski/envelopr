import type { BudgetMonthDto, CategoryDto, UpdateAssignmentsInput } from "@envelopr/shared";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Money } from "@/components/money";
import { formatAmountInput, MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { currentLocale } from "@/i18n";
import { useMoney } from "@/lib/ledger";
import { cn } from "@/lib/utils";

type CategoryMonth = BudgetMonthDto["categories"][string];

export function AssignedInput({
  category,
  value,
  currency,
  save,
  className,
}: {
  category: CategoryDto;
  value: CategoryMonth;
  currency: string;
  save: (changes: UpdateAssignmentsInput) => Promise<void>;
  className?: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<{ text: string; assigned: number; version: string | null }>();
  const [pending, setPending] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const display = formatAmountInput(value.assigned, currency, currentLocale());

  async function commit() {
    if (!draft) return;
    const assigned = parseAmountInput(draft.text, currency) ?? 0;
    if (!Number.isSafeInteger(assigned)) {
      setInvalid(true);
      return;
    }
    setDraft(undefined);
    if (assigned === draft.assigned) return;
    setPending(true);
    try {
      await save([{ categoryId: category.id, assigned, version: draft.version }]);
    } finally {
      setPending(false);
    }
  }

  return (
    <MoneyInput
      aria-label={`${category.name} · ${t("categories.assigned")}`}
      aria-invalid={invalid}
      title={invalid ? t("categories.invalidAmount") : undefined}
      data-budget-assignment=""
      className={cn("h-8 px-1.5", className)}
      readOnly={pending}
      value={draft?.text ?? display}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        setInvalid(false);
        setDraft({
          assigned: draft?.assigned ?? value.assigned,
          version: draft ? draft.version : value.version,
          text: event.target.value,
        });
      }}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setInvalid(false);
          setDraft(undefined);
        }
        if (event.key !== "Enter") return;
        event.preventDefault();
        const input = event.currentTarget;
        const fields = [
          ...document.querySelectorAll<HTMLInputElement>("input[data-budget-assignment]"),
        ];
        const next = fields[fields.indexOf(input) + 1];
        if (next) next.focus();
        else input.blur();
      }}
    />
  );
}

export function MoveMoneyDialog({
  budgetId,
  source,
  categories,
  month,
  currency,
  save,
  onClose,
}: {
  budgetId: string;
  source: CategoryDto;
  categories: CategoryDto[];
  month: BudgetMonthDto;
  currency: string;
  save: (changes: UpdateAssignmentsInput) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [snapshot] = useState(month);
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");
  const [pending, setPending] = useState(false);
  const from = snapshot.categories[source.id];
  const to = snapshot.categories[destination];
  const minor = parseAmountInput(amount, currency);
  const valid =
    Number.isSafeInteger(minor) &&
    minor !== null &&
    minor > 0 &&
    from &&
    to &&
    minor <= from.available &&
    Number.isSafeInteger(from.assigned - minor) &&
    Number.isSafeInteger(to.assigned + minor);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || pending) return;
    setPending(true);
    try {
      await save([
        { categoryId: source.id, assigned: from.assigned - minor, version: from.version },
        { categoryId: destination, assigned: to.assigned + minor, version: to.version },
      ]);
      onClose();
    } finally {
      setPending(false);
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${t("categories.move")} · ${source.name}`}
    >
      <form className="grid gap-4 pb-2" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">
          {t("categories.available")} <Money budgetId={budgetId} value={from?.available ?? 0} />
        </p>
        <div className="grid gap-1.5">
          <Label htmlFor="move-destination">{t("categories.destination")}</Label>
          <Select value={destination} onValueChange={setDestination}>
            <SelectTrigger id="move-destination" className="w-full">
              <SelectValue placeholder={t("categories.chooseCategory")} />
            </SelectTrigger>
            <SelectContent>
              {categories
                .filter((category) => category.id !== source.id)
                .map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="move-amount">{t("transactions.amount")}</Label>
          <MoneyInput
            id="move-amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!valid || pending}>
            {t("categories.move")}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}

const FROM_READY_TO_ASSIGN = "ready-to-assign";

/**
 * Covers a category's overspending with money from Ready to Assign or from another category
 * that has money available (like "Cover overspending" in YNAB).
 */
export function CoverOverspendingDialog({
  budgetId,
  target,
  categories,
  month,
  currency,
  save,
  onClose,
}: {
  budgetId: string;
  target: CategoryDto;
  categories: CategoryDto[];
  month: BudgetMonthDto;
  currency: string;
  save: (changes: UpdateAssignmentsInput) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useMoney(budgetId);
  const [snapshot] = useState(month);
  const to = snapshot.categories[target.id];
  const missing = Math.max(0, -(to?.available ?? 0));
  const sources = categories.filter(
    (category) =>
      category.id !== target.id && (snapshot.categories[category.id]?.available ?? 0) > 0,
  );
  const [sourceId, setSourceId] = useState(FROM_READY_TO_ASSIGN);
  const [amount, setAmount] = useState(formatAmountInput(missing, currency, currentLocale()));
  const [pending, setPending] = useState(false);
  const from = sourceId === FROM_READY_TO_ASSIGN ? null : snapshot.categories[sourceId];
  const minor = parseAmountInput(amount, currency);
  const tooMuch = from !== null && minor !== null && minor > (from?.available ?? 0);
  const valid =
    to !== undefined &&
    minor !== null &&
    Number.isSafeInteger(minor) &&
    minor > 0 &&
    !tooMuch &&
    (sourceId === FROM_READY_TO_ASSIGN || from !== undefined);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || pending || !to || minor === null) return;
    setPending(true);
    try {
      const raise = { categoryId: target.id, assigned: to.assigned + minor, version: to.version };
      await save(
        from
          ? [
              { categoryId: sourceId, assigned: from.assigned - minor, version: from.version },
              raise,
            ]
          : [raise],
      );
      onClose();
    } finally {
      setPending(false);
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${t("assign.coverTitle")} · ${target.name}`}
    >
      <form className="grid gap-4 pb-2" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">
          {t("assign.overspentBy")}{" "}
          <Money budgetId={budgetId} value={-missing} className="font-semibold" />
        </p>
        <div className="grid gap-1.5">
          <Label htmlFor="cover-source">{t("assign.coverFrom")}</Label>
          <Select value={sourceId} onValueChange={setSourceId}>
            <SelectTrigger id="cover-source" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FROM_READY_TO_ASSIGN}>
                {t("ledger.readyToAssign")} · {format(snapshot.readyToAssign)}
              </SelectItem>
              {sources.map((category) => (
                <SelectItem key={category.id} value={category.id}>
                  {category.name} · {format(snapshot.categories[category.id]?.available ?? 0)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cover-amount">{t("transactions.amount")}</Label>
          <MoneyInput
            id="cover-amount"
            value={amount}
            aria-invalid={tooMuch}
            onChange={(event) => setAmount(event.target.value)}
          />
          {tooMuch && <p className="text-xs text-destructive">{t("assign.notEnough")}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!valid || pending}>
            {t("assign.cover")}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}
